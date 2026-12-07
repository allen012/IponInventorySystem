-- =====================================================================
-- Piggy Bank – ONE SHARED ACCOUNT version (both partners log in with the
-- same email + password on their own devices; no partner connecting).
-- Run once in: Supabase Dashboard > SQL Editor > New query > Run
--
-- Already ran the OLD two-account script? Un-comment and run this block
-- first (it deletes the old data), then run the rest of the file:
--   drop trigger if exists on_auth_user_created on auth.users;
--   drop policy if exists "couple reads goal photos"   on storage.objects;
--   drop policy if exists "couple uploads goal photos" on storage.objects;
--   drop policy if exists "couple updates goal photos" on storage.objects;
--   drop policy if exists "couple deletes goal photos" on storage.objects;
--   drop table if exists public.notifications, public.transactions, public.goal_secrets,
--     public.goals, public.couple_members, public.couple_secrets, public.couples, public.profiles cascade;
--
-- NOTE: with one account, the database no longer hides anything between
-- the two of you. Hidden amounts are now only hidden on screen.
-- Goal targets are still unreadable by the browser (progress = % only).
-- =====================================================================

create table public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  display_name  text not null check (char_length(trim(display_name)) > 0),
  pet_name      text not null default 'Mochi' check (char_length(trim(pet_name)) between 1 and 20),
  created_at    timestamptz not null default now()
);

create table public.goals (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name           text not null check (char_length(trim(name)) > 0),
  target_date    date not null,
  partner1_name  text not null,
  partner2_name  text not null,
  photo_path     text,                                         -- Storage path in bucket goal-photos
  created_at     date not null default (timezone('Asia/Manila', now()))::date,  -- local date, not UTC
  check (lower(trim(partner1_name)) <> lower(trim(partner2_name)))
);
create index on public.goals (user_id);

-- Target amount lives apart so the browser can never read it (no RLS policies).
create table public.goal_secrets (
  goal_id        uuid primary key references public.goals(id) on delete cascade,
  target_amount  numeric(14,2) not null check (target_amount > 0)
);

-- partner_slot: 0 = partner1_name, 1 = partner2_name
-- device_id: which phone/computer saved it (so that device skips its own toast)
create table public.transactions (
  id            uuid primary key default gen_random_uuid(),
  goal_id       uuid not null references public.goals(id) on delete cascade,
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  partner_slot  smallint not null check (partner_slot in (0,1)),
  type          text not null check (type in ('in','out')),
  amount        numeric(14,2) not null check (amount > 0),
  tx_date       date not null,
  note          text not null default '',
  device_id     text,
  created_at    timestamptz not null default now()
);
create index on public.transactions (goal_id, tx_date);
create index on public.transactions (user_id, tx_date);

create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  text        text not null,
  is_read     boolean not null default false,
  device_id   text,
  created_at  timestamptz not null default now()
);
create index on public.notifications (user_id, created_at desc);

-- ---------------------------------------------------------------------
-- Sign up: auto-create profile
-- ---------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, display_name)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(new.email, '@', 1)));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- Goals
-- ---------------------------------------------------------------------
create or replace function public.create_goal(
  p_name text, p_target numeric, p_date date, p_partner1 text, p_partner2 text, p_photo_path text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare gid uuid;
begin
  if auth.uid() is null then raise exception 'Not logged in'; end if;
  if p_target is null or p_target <= 0 then raise exception 'Enter a valid target amount'; end if;
  insert into public.goals(user_id, name, target_date, partner1_name, partner2_name, photo_path)
  values (auth.uid(), trim(p_name), p_date, trim(p_partner1), trim(p_partner2), p_photo_path)
  returning id into gid;
  insert into public.goal_secrets(goal_id, target_amount) values (gid, p_target);
  return gid;
end $$;

-- ---------------------------------------------------------------------
-- Transactions: withdrawal check + notification for the other device
-- ---------------------------------------------------------------------
create or replace function public.tx_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare bal numeric;
begin
  if not exists (select 1 from public.goals g where g.id = new.goal_id and g.user_id = auth.uid()) then
    raise exception 'Goal not found';
  end if;
  new.user_id := auth.uid();
  if new.type = 'out' then
    select coalesce(sum(case when type='out' then -amount else amount end), 0) into bal
    from public.transactions where goal_id = new.goal_id and partner_slot = new.partner_slot;
    if new.amount > bal then
      raise exception 'You can only withdraw up to what was saved for this person on this goal.';
    end if;
  end if;
  return new;
end $$;
create trigger tx_check before insert on public.transactions
  for each row execute function public.tx_before_insert();

create or replace function public.tx_after_insert()
returns trigger language plpgsql security definer set search_path = public as $$
declare g public.goals%rowtype; nm text;
begin
  select * into g from public.goals where id = new.goal_id;
  nm := case new.partner_slot when 0 then g.partner1_name else g.partner2_name end;
  insert into public.notifications(user_id, text, device_id)
  values (new.user_id,
    case new.type when 'in' then nm || ' added a contribution to “' || g.name || '” 🐷'
                  else nm || ' took money out of “' || g.name || '”.' end,
    new.device_id);
  return new;
end $$;
create trigger tx_notify after insert on public.transactions
  for each row execute function public.tx_after_insert();

-- ---------------------------------------------------------------------
-- Percentage-only progress, calendar status, and cat-pet days
-- ---------------------------------------------------------------------
create or replace function public.goal_progress()
returns table(goal_id uuid, pct numeric)
language sql stable security definer set search_path = public as $$
  select g.id,
         round(greatest(0, least(100, coalesce(n.net,0) / s.target_amount * 100)), 1)
  from public.goals g
  join public.goal_secrets s on s.goal_id = g.id
  left join (select goal_id, sum(case when type='out' then -amount else amount end) as net
             from public.transactions where user_id = auth.uid() group by goal_id) n on n.goal_id = g.id
  where g.user_id = auth.uid()
$$;

create or replace function public.overall_progress()
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(round(
    sum(least(s.target_amount, greatest(0, coalesce(n.net,0)))) / nullif(sum(s.target_amount),0) * 100, 1), 0)
  from public.goals g
  join public.goal_secrets s on s.goal_id = g.id
  left join (select goal_id, sum(case when type='out' then -amount else amount end) as net
             from public.transactions where user_id = auth.uid() group by goal_id) n on n.goal_id = g.id
  where g.user_id = auth.uid()
$$;

create or replace function public.goal_calendar(p_goal uuid, p_from date, p_to date)
returns table(day date, p1_saved boolean, p2_saved boolean)
language sql stable security definer set search_path = public as $$
  select t.tx_date, bool_or(t.partner_slot = 0), bool_or(t.partner_slot = 1)
  from public.transactions t join public.goals g on g.id = t.goal_id
  where t.goal_id = p_goal and g.user_id = auth.uid()
    and t.type = 'in' and t.tx_date between p_from and p_to
  group by t.tx_date
$$;

-- Cat pet: which partner slots deposited on each day, across ALL goals.
create or replace function public.pet_days()
returns table(day date, p1_saved boolean, p2_saved boolean)
language sql stable security definer set search_path = public as $$
  select t.tx_date, bool_or(t.partner_slot = 0), bool_or(t.partner_slot = 1)
  from public.transactions t
  where t.user_id = auth.uid() and t.type = 'in'
  group by t.tx_date
$$;

-- ---------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------
alter table public.profiles       enable row level security;
alter table public.goals          enable row level security;
alter table public.goal_secrets   enable row level security;   -- no policies = locked
alter table public.transactions   enable row level security;
alter table public.notifications  enable row level security;

create policy "read own profile"   on public.profiles for select to authenticated using (id = auth.uid());
create policy "edit own profile"   on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy "read own goals"     on public.goals for select to authenticated using (user_id = auth.uid());
create policy "update own goals"   on public.goals for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "delete own goals"   on public.goals for delete to authenticated using (user_id = auth.uid());
create policy "read own tx"        on public.transactions for select to authenticated using (user_id = auth.uid());
create policy "add own tx"         on public.transactions for insert to authenticated with check (user_id = auth.uid());
create policy "remove own tx"      on public.transactions for delete to authenticated using (user_id = auth.uid());
create policy "read own notes"     on public.notifications for select to authenticated using (user_id = auth.uid());
create policy "mark own notes read" on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

revoke all on all tables in schema public from anon, authenticated;
grant select, update (display_name, pet_name)      on public.profiles      to authenticated;
grant select, update (name, target_date, partner1_name, partner2_name, photo_path), delete on public.goals to authenticated;
grant select, insert, delete                           on public.transactions  to authenticated;
grant select, update (is_read)                         on public.notifications to authenticated;

revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.create_goal(text, numeric, date, text, text, text),
  public.goal_progress(), public.overall_progress(),
  public.goal_calendar(uuid, date, date), public.pet_days()
to authenticated;

-- ---------------------------------------------------------------------
-- Realtime: the other device updates the moment one of you saves
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.notifications;

-- ---------------------------------------------------------------------
-- Photos: private bucket, max 1 MB, JPEG only. Path: <user_id>/<goal_id>.jpg
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('goal-photos', 'goal-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "own goal photos read"   on storage.objects for select to authenticated
  using (bucket_id = 'goal-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own goal photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'goal-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own goal photos update" on storage.objects for update to authenticated
  using (bucket_id = 'goal-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "own goal photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'goal-photos' and (storage.foldername(name))[1] = auth.uid()::text);

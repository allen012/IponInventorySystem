-- Already ran supabase-setup.sql? Run ONLY this file once (keeps all your data).
alter table public.profiles
  add column if not exists pet_name text not null default 'Mochi'
  check (char_length(trim(pet_name)) between 1 and 20);
grant update (display_name, pet_name) on public.profiles to authenticated;

/* =====================================================================
   Piggy Bank – Supabase version
   1) Paste your Project URL and anon key below.
   2) index.html must load the supabase-js library BEFORE this file.
   ===================================================================== */
const SUPABASE_URL = "https://nohgofscoczqdujtjivb.supabase.co";
const SUPABASE_KEY = "sb_publishable_eqd26eMx0wQLf4VelVa6ZA_EFqkb0eL";

// Must be read BEFORE the client starts (the client removes the link tokens from the URL)
let recovering = /type=recovery/.test(location.hash);

// Stop with a clear message instead of a blank page
if (typeof supabase === "undefined") {
  document.body.innerHTML = "<p style='padding:20px;font:16px system-ui'>The Supabase library did not load. Check your internet connection and that index.html has the supabase-js script line ABOVE app.js.</p>";
  throw new Error("supabase-js not loaded");
}
if (/PASTE-YOUR/.test(SUPABASE_URL + SUPABASE_KEY)) {
  document.body.innerHTML = "<p style='padding:20px;font:16px system-ui'>Open <b>app.js</b>, paste your Supabase <b>Project URL</b> and <b>anon key</b> on lines 7 and 8, save, then refresh this page.</p>";
  throw new Error("Supabase keys not set");
}

const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

/* ---------- small helpers ---------- */
const $ = id => document.getElementById(id);
const iso = d => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const say = (id, t, ok) => { const e = $(id); e.textContent = t; e.className = "msg" + (ok ? " ok" : "") };
const errText = e => (e && e.message) || "Something went wrong. Please try again.";
// One id per browser/phone, so a device does not get a toast for its own saves
const DEVICE = (() => { try { let d = localStorage.getItem("pb_device"); if (!d) { d = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2); localStorage.setItem("pb_device", d) } return d } catch (e) { return "tmp-" + Math.random().toString(36).slice(2) } })();
let tt;
function toast(t) { $("toast").textContent = t; $("toast").classList.remove("hide"); clearTimeout(tt); tt = setTimeout(() => $("toast").classList.add("hide"), 6000) }

/* ---------- state ---------- */
let U = null;          // logged-in auth user
let PROF = null;       // profile {id, display_name}
let petDays = {};      // "YYYY-MM-DD" -> [partner1 saved, partner2 saved] across all goals
let goals = [], tx = [], prog = {}, overall = 0, notes = [], photoUrls = {}, calCache = {};
let chan = null, busy = false;
let today = new Date(), view = new Date(today.getFullYear(), today.getMonth(), 1), selDay = iso(today);
let selGoal = null, confirmG = null, confirmT = null, phFor = null;

/* ---------- AMOUNT INPUTS (1,000 / 100,000) ---------- */
const fmtAmt = el => {
  const v = el.value.replace(/[^0-9.]/g, ""), p = v.split(".");
  const i = p[0].replace(/^0+(?=\d)/, "").replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  el.value = p.length > 1 ? i + "." + p.slice(1).join("").slice(0, 2) : i
};
const num = el => parseFloat(el.value.replace(/,/g, ""));
["gAmt", "xAmt"].forEach(id => $(id).addEventListener("input", e => fmtAmt(e.target)));

/* =====================================================================
   SCREENS
   ===================================================================== */
let curTab = "login";
function setTab(name) {
  curTab = name;
  document.querySelectorAll("[data-tab]").forEach(x => x.classList.toggle("on", x.dataset.tab === name));
  $("fLogin").classList.toggle("hide", name !== "login");
  $("fSignup").classList.toggle("hide", name !== "signup");
  $("fForgot").classList.toggle("hide", name !== "forgot");
  say("aMsg", "");
}
document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => setTab(b.dataset.tab));

// mode: "auth" | "reset" | "app"
function show(mode) {
  const inApp = mode === "app";
  document.body.classList.toggle("loggedout", !inApp);
  $("auth").classList.toggle("hide", inApp);
  $("app").classList.toggle("hide", !inApp);
  $("authTabs").classList.toggle("hide", mode !== "auth");
  $("fReset").classList.toggle("hide", mode !== "reset");
  if (mode === "auth") setTab(curTab);
  else ["fLogin", "fSignup", "fForgot"].forEach(i => $(i).classList.add("hide"));
}

/* =====================================================================
   AUTH (Supabase Auth)
   ===================================================================== */
$("fSignup").onsubmit = async e => {
  e.preventDefault();
  const name = $("sName").value.trim(), email = $("sEmail").value.trim().toLowerCase(), pw = $("sPw").value;
  say("aMsg", "Creating your account…", 1);
  const { data, error } = await db.auth.signUp({
    email, password: pw,
    options: { data: { name }, emailRedirectTo: location.origin + location.pathname }
  });
  if (error) return say("aMsg", errText(error));
  if (data.user && data.user.identities && data.user.identities.length === 0)
    return say("aMsg", "An account with that email already exists.");
  e.target.reset();
  if (!data.session) {            // "Confirm email" is ON in Supabase
    setTab("login");
    return say("aMsg", "Account created! Check your email to confirm it, then log in.", 1);
  }
  U = data.user; say("aMsg", ""); await enter();
};

$("fLogin").onsubmit = async e => {
  e.preventDefault();
  const { data, error } = await db.auth.signInWithPassword({
    email: $("lEmail").value.trim().toLowerCase(), password: $("lPw").value
  });
  if (error) return say("aMsg", /confirm/i.test(error.message)
    ? "Please confirm your email first (check your inbox)." : "Wrong email or password.");
  e.target.reset(); U = data.user; say("aMsg", "");
  await enter();
  const n = notes.filter(x => !x.is_read).length;
  if (n) toast("You have " + n + " new notification" + (n > 1 ? "s" : "") + " 🔔");
};

$("fForgot").onsubmit = async e => {
  e.preventDefault();
  const { error } = await db.auth.resetPasswordForEmail($("fEmail").value.trim().toLowerCase(),
    { redirectTo: location.origin + location.pathname });
  if (error) return say("aMsg", errText(error));
  e.target.reset();
  say("aMsg", "If that email has an account, we sent a reset link. Check your inbox.", 1);
};

// Shown after the person clicks the link in the reset email
$("fReset").onsubmit = async e => {
  e.preventDefault();
  const { error } = await db.auth.updateUser({ password: $("rPw").value });
  if (error) return say("aMsg", errText(error));
  history.replaceState(null, "", location.pathname + location.search);
  recovering = false; e.target.reset(); say("aMsg", "");
  toast("Password updated ✅");
  await boot();
};

db.auth.onAuthStateChange(ev => { if (ev === "PASSWORD_RECOVERY") { recovering = true; setTimeout(() => show("reset"), 0) } });

async function logout() {
  if (chan) { db.removeChannel(chan); chan = null }
  await db.auth.signOut();
  U = PROF = null; petDays = {}; goals = []; tx = []; prog = {}; overall = 0; notes = []; calCache = {}; selGoal = null;
  $("notes").classList.add("hide"); curTab = "login"; show("auth");
}
$("out").onclick = logout;

/* =====================================================================
   BOOT: decide which screen to show
   ===================================================================== */
async function boot() {
  const { data: { session } } = await db.auth.getSession();
  if (!session) { U = null; show("auth"); return }
  U = session.user;
  if (recovering) { show("reset"); return }
  await enter();
}

async function enter() {
  const { data: prof, error } = await db.from("profiles").select("id,display_name,pet_name").eq("id", U.id).maybeSingle();
  if (error || !prof) {
    await logout();
    return say("aMsg", "Your account profile was not found. Make sure you ran the SQL setup in Supabase.");
  }
  PROF = prof;
  show("app"); subscribe();
  $("xDate").value = iso(today);
  await refresh();
}

/* =====================================================================
   DATA LOADING
   ===================================================================== */
async function refresh() {
  const [g, t, pr, ov, nt, pd] = await Promise.all([
    db.from("goals").select("*").order("created_at").order("name"),
    db.from("transactions").select("*").order("created_at", { ascending: false }),
    db.rpc("goal_progress"),
    db.rpc("overall_progress"),
    db.from("notifications").select("*").order("created_at", { ascending: false }).limit(30),
    db.rpc("pet_days")
  ]);
  const bad = [g, t, pr, ov, nt, pd].find(r => r.error);
  if (bad) { toast(errText(bad.error)); return }
  goals = g.data;
  tx = t.data.map(x => ({ ...x, amount: Number(x.amount) }));
  prog = {}; pr.data.forEach(r => prog[r.goal_id] = Number(r.pct));
  overall = Number(ov.data) || 0;
  notes = nt.data; petDays = {}; pd.data.forEach(r => petDays[r.day] = [r.p1_saved, r.p2_saved]);
  if (!goals.find(x => x.id === selGoal)) selGoal = goals[0] ? goals[0].id : null;
  await Promise.all([loadCal(), loadPhotos()]);
  render();
}

// Which partner saved on which day (no amounts) – used for the calendar colours
async function loadCal() {
  const g = curGoal(); if (!g) return;
  const { data, error } = await db.rpc("goal_calendar", { p_goal: g.id, p_from: "2000-01-01", p_to: "2100-12-31" });
  if (error) { toast(errText(error)); return }
  const m = {}; data.forEach(r => m[r.day] = [r.p1_saved, r.p2_saved]);
  calCache[g.id] = m;
}

async function loadPhotos() {
  photoUrls = {};
  const paths = goals.filter(g => g.photo_path).map(g => g.photo_path);
  if (!paths.length) return;
  const { data, error } = await db.storage.from("goal-photos").createSignedUrls(paths, 3600);
  if (error || !data) return;
  data.forEach(d => { if (d.signedUrl) photoUrls[d.path] = d.signedUrl });
}

/* ---------- realtime: partner activity arrives instantly ---------- */
function subscribe() {
  if (chan) db.removeChannel(chan);
  chan = db.channel("notes-" + U.id)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: "user_id=eq." + U.id },
      p => { if (p.new.device_id !== DEVICE) toast("🔔 " + p.new.text); refresh() })
    .subscribe();
}

/* =====================================================================
   NOTIFICATIONS
   ===================================================================== */
function bell() {
  const n = notes.filter(x => !x.is_read).length;
  $("bc").textContent = n; $("bc").classList.toggle("hide", !n);
  $("notes").innerHTML = "<h2>Notifications</h2>" + (notes.length ? notes.slice(0, 15).map(x =>
    `<div class="note ${x.is_read ? "" : "new"}">${esc(x.text)}<div class="sub">${new Date(x.created_at).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" })}</div></div>`).join("") : '<div class="empty">Nothing yet.</div>')
}
$("bell").onclick = async () => {
  const closed = $("notes").classList.toggle("hide");
  if (closed) return;
  bell();
  if (notes.some(x => !x.is_read)) {
    await db.from("notifications").update({ is_read: true }).eq("user_id", U.id).eq("is_read", false);
    notes.forEach(x => x.is_read = true); $("bc").classList.add("hide");
  }
};

/* =====================================================================
   PHOTOS (Supabase Storage, private bucket "goal-photos")
   ===================================================================== */
const shrink = f => new Promise((res, rej) => {
  const url = URL.createObjectURL(f), im = new Image();
  im.onerror = () => rej(new Error("Could not read that image."));
  im.onload = () => {
    const s = Math.min(1, 640 / Math.max(im.width, im.height)), c = document.createElement("canvas");
    c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
    c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    c.toBlob(b => b ? res(b) : rej(new Error("Could not process that image.")), "image/jpeg", .75);
  };
  im.src = url;
});
async function uploadPhoto(goalId, file) {
  try {
    const blob = await shrink(file), path = U.id + "/" + goalId + ".jpg";
    let r = await db.storage.from("goal-photos").upload(path, blob, { contentType: "image/jpeg", upsert: true });
    if (r.error) throw r.error;
    r = await db.from("goals").update({ photo_path: path }).eq("id", goalId);
    if (r.error) throw r.error;
    return true;
  } catch (x) { toast("Photo could not be saved: " + errText(x)); return false }
}
async function removePhoto(goalId) {
  const g = goals.find(x => x.id === goalId); if (!g || !g.photo_path) return;
  await db.storage.from("goal-photos").remove([g.photo_path]);
  const { error } = await db.from("goals").update({ photo_path: null }).eq("id", goalId);
  if (error) toast(errText(error));
  await refresh();
}
$("phIn").onchange = async e => {
  const f = e.target.files[0]; if (!f || !phFor) return;
  const id = phFor; phFor = null;
  if (await uploadPhoto(id, f)) await refresh();
};

/* =====================================================================
   RENDER
   ===================================================================== */
const P = g => g ? [g.partner1_name, g.partner2_name] : ["Partner 1", "Partner 2"];
const curGoal = () => goals.find(g => g.id === selGoal) || goals[0] || null;
const calEntry = (g, k) => (calCache[g.id] || {})[k];
const cnt = (g, k) => { const e = calEntry(g, k); return e ? (e[0] ? 1 : 0) + (e[1] ? 1 : 0) : 0 };

function render() {
  $("who").textContent = "Hi " + PROF.display_name + " · saving together";
  $("myNet").textContent = "₱******"; $("myDW").textContent = "Deposited ₱**** · Withdrawn ₱****";
  $("allPct").textContent = overall.toFixed(1) + "%"; $("allBar").style.width = overall + "%";

  $("goals").innerHTML = goals.length ? goals.map(g => {
    const x = prog[g.id] || 0, n = P(g), ph = g.photo_path ? photoUrls[g.photo_path] : "",
      dl = Math.ceil((new Date(g.target_date + "T00:00") - new Date(iso(today) + "T00:00")) / 864e5);
    return `<div class="goal ${g.id === selGoal ? "sel" : ""} ${x >= 100 ? "done" : ""}" data-g="${g.id}">${ph ? `<img class="gph" src="${ph}" alt="">` : ""}<div class="row"><b>${esc(g.name)}</b><b>${x.toFixed(1)}%</b></div><div class="bar"><i style="width:${x}%"></i></div>
    <div class="sub">${esc(n[0])} &amp; ${esc(n[1])} · ${x >= 100 ? "Goal reached! 🎉" : dl < 0 ? "target date passed" : dl + " days left"} (${g.target_date})</div><div class="gact">${confirmG === g.id ? `<span class="sub">Remove this goal and all its entries?</span><button class="wd" data-delyes="${g.id}">Yes, remove</button><button class="ghost" data-delno="1">Cancel</button>` : `<button class="ghost" data-ph="${g.id}">${g.photo_path ? "Change photo" : "Add photo"}</button>${g.photo_path ? `<button class="ghost" data-phrm="${g.id}">Remove photo</button>` : ""}<button class="ghost" data-delg="${g.id}" aria-label="Remove goal ${esc(g.name)}">Remove goal</button>`}</div></div>`
  }).join("") : '<div class="empty">No goals yet. Add your first one below.</div>';

  $("xGoal").innerHTML = goals.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join("");
  if (selGoal) $("xGoal").value = selGoal;
  const old = $("xWho").value, g0 = curGoal();
  $("xWho").innerHTML = g0 ? P(g0).map((n, i) => `<option value="${i}">${esc(n)}</option>`).join("") : ""; if (old !== "") $("xWho").value = old;
  const last = goals[goals.length - 1];
  if (last && !$("gP1").value && !$("gP2").value) { $("gP1").value = P(last)[0]; $("gP2").value = P(last)[1] }
  if (!goals.length) $("addGoal").open = true;
  cal(); bell(); petRender();
}

function stats(g) {
  if (!g || !g.created_at) return null;
  const td = iso(today); let miss = 0, both = 0, part = 0, run = 0;
  for (let d = new Date(g.created_at + "T00:00"); iso(d) <= td; d.setDate(d.getDate() + 1)) {
    const k = iso(d), w = cnt(g, k);
    if (k === td) { if (w === 2) run++; continue }
    if (w === 2) { both++; run++ } else { if (w === 1) part++; else miss++; run = 0 }
  }
  return { miss, both, part, streak: run }
}

function cal() {
  const g = curGoal(), names = P(g), td = iso(today);
  $("calGoal").textContent = g ? "Calendar for: " + g.name + " (" + names[0] + " & " + names[1] + ")" : "Add a goal to start tracking your saving days.";
  $("mTitle").textContent = view.toLocaleString("en-US", { month: "long", year: "numeric" });
  $("dows").innerHTML = ["S", "M", "T", "W", "T", "F", "S"].map(d => `<div class="dow">${d}</div>`).join("");
  const first = new Date(view.getFullYear(), view.getMonth(), 1).getDay(), n = new Date(view.getFullYear(), view.getMonth() + 1, 0).getDate();
  let h = ""; for (let i = 0; i < first; i++) h += '<div class="day blank"></div>';
  for (let d = 1; d <= n; d++) {
    const k = iso(new Date(view.getFullYear(), view.getMonth(), d)); let cl = "", my = 0;
    if (g) {
      const w = cnt(g, k); cl = w === 2 ? "g" : w === 1 ? "y" : (k < td && g.created_at && k >= g.created_at ? "r" : "");
      my = tx.filter(t => t.goal_id === g.id && t.tx_date === k && t.type === "in").reduce((a, t) => a + t.amount, 0)
    }
    h += `<button class="day ${cl} ${k === selDay ? "sel" : ""} ${k === td ? "today" : ""}" data-d="${k}">${d}${my > 0 ? `<small>${my >= 1000 ? +(my / 1000).toFixed(1) + "k" : Math.round(my)}</small>` : ""}</button>`
  }
  $("cal").innerHTML = h; $("dTitle").textContent = "Your entries on " + selDay;
  const st = stats(g); $("stats").innerHTML = st ? "🔥 Streak: <b>" + st.streak + "</b> day" + (st.streak === 1 ? "" : "s") + " · ✅ Both saved: <b>" + st.both + "</b> · 🟡 One saved: <b>" + st.part + "</b> · 🔴 Missed: <b>" + st.miss + "</b>" : "";
  if (!g) { $("dStatus").textContent = ""; $("list").innerHTML = '<div class="empty">No goal yet.</div>'; return }
  const e = calEntry(g, selDay) || [false, false];
  $("dStatus").textContent = names.map((x, i) => x + (e[i] ? " ✓ saved" : " ✕ not yet")).join("  ·  ") + (cnt(g, selDay) === 0 && selDay < td && g.created_at && selDay >= g.created_at ? "  ·  🔴 Nobody saved on this day" : "");
  const items = tx.filter(t => t.goal_id === g.id && t.tx_date === selDay);   // already newest first
  $("list").innerHTML = items.length ? items.map(t =>
    `<div class="tx"><div><b>${esc(names[t.partner_slot] !== undefined ? names[t.partner_slot] : "")}</b><div class="sub">${t.type === "in" ? "Deposit" : "Withdrawal"}${t.note ? " · " + esc(t.note) : ""}</div></div>
    <div style="text-align:right"><div class="${t.type === "in" ? "dep" : "out"}">${t.type === "in" ? "+" : "−"}₱••••</div>${confirmT === t.id ? `<button class="ghost wd" data-rmy="${t.id}" style="color:#fff;border:0">Yes, remove</button> <button class="ghost" data-rmn="1">Cancel</button>` : `<button class="ghost" data-rm="${t.id}">Remove</button>`}</div></div>`).join("") : '<div class="empty">No entries of yours for this goal on this day.</div>'
}

/* =====================================================================
   ACTIONS
   ===================================================================== */
async function addTx(type) {
  if (busy) return;
  const goal = goals.find(x => x.id === $("xGoal").value), amt = num($("xAmt")), d = $("xDate").value, who = parseInt($("xWho").value, 10);
  if (!goal) return say("xMsg", "Add a savings goal first.");
  if (!(amt > 0) || !d || !(who === 0 || who === 1)) return say("xMsg", "Choose who is contributing, then enter a valid amount and date.");
  busy = true;
  const { error } = await db.from("transactions").insert({
    goal_id: goal.id, partner_slot: who, type, amount: amt, tx_date: d, note: $("xNote").value.trim(), device_id: DEVICE
  });
  busy = false;
  if (error) return say("xMsg", errText(error));    // includes the "withdraw too much" rule from the database
  selGoal = goal.id; selDay = d; view = new Date(d.slice(0, 4), d.slice(5, 7) - 1, 1); $("xAmt").value = $("xNote").value = "";
  say("xMsg", (type === "in" ? "Deposit" : "Withdrawal") + " recorded. Your partner's device updates automatically.", 1);
  await refresh();
}
$("bDep").onclick = () => addTx("in"); $("bWd").onclick = () => addTx("out");
$("xGoal").onchange = async () => { selGoal = $("xGoal").value; await loadCal(); render() };

$("fGoal").onsubmit = async e => {
  e.preventDefault();
  if (busy) return;
  const a = $("gP1").value.trim(), b = $("gP2").value.trim(), name = $("gName").value.trim(), pf = $("gPh").files[0];
  if (!a || !b || a.toLowerCase() === b.toLowerCase()) return say("gMsg", "Enter two different partner names to complete the goal.");
  const tg = num($("gAmt")); if (!(tg > 0)) return say("gMsg", "Enter a valid target amount.");
  busy = true;
  const { data: gid, error } = await db.rpc("create_goal", {
    p_name: name, p_target: tg, p_date: $("gDate").value, p_partner1: a, p_partner2: b, p_photo_path: null
  });
  if (error) { busy = false; return say("gMsg", errText(error)) }
  if (pf) await uploadPhoto(gid, pf);
  busy = false;
  selGoal = gid; e.target.reset(); $("gP1").value = a; $("gP2").value = b;
  say("gMsg", "Goal added.", 1); await refresh();
};

$("goals").onclick = async e => {
  const q = e.target.closest("button");
  if (q) {
    const d = q.dataset;
    if (d.delg) { confirmG = d.delg; render(); return }
    if (d.delno) { confirmG = null; render(); return }
    if (d.ph) { phFor = d.ph; $("phIn").value = ""; $("phIn").click(); return }
    if (d.phrm) { await removePhoto(d.phrm); return }
    if (d.delyes) {
      const g = goals.find(y => y.id === d.delyes); confirmG = null;
      const { error } = await db.from("goals").delete().eq("id", d.delyes);   // its entries are removed automatically
      if (error) { toast(errText(error)); render(); return }
      if (g && g.photo_path) await db.storage.from("goal-photos").remove([g.photo_path]);
      await refresh(); return
    }
  }
  const b = e.target.closest("[data-g]"); if (b) { selGoal = b.dataset.g; await loadCal(); render() }
};

$("cal").onclick = e => { const b = e.target.closest("[data-d]"); if (b) { selDay = b.dataset.d; $("xDate").value = selDay; render() } };

$("list").onclick = async e => {
  const b = e.target.closest("button"); if (!b) return; const d = b.dataset;
  if (d.rm) { confirmT = d.rm; render() }
  else if (d.rmy) {
    confirmT = null;
    const { error } = await db.from("transactions").delete().eq("id", d.rmy);
    if (error) toast(errText(error));
    await refresh();
  }
  else if (d.rmn) { confirmT = null; render() }
};

$("prev").onclick = () => { view = new Date(view.getFullYear(), view.getMonth() - 1, 1); render() };
$("next").onclick = () => { view = new Date(view.getFullYear(), view.getMonth() + 1, 1); render() };

/* =====================================================================
   CAT PET  (the rules are the numbers in PET below, change them freely)
   A "pet day" = both partners saved (deposit) on the same day, on any goal.
   ===================================================================== */
/* PET START */
const PET = {
  dieAfterMissed: 2,   // days in a row without a pet day before the cat dies
  reviveDays: 2,       // pet days in a row needed after death for a new kitten
  stages: [[1, "Kitten", 3.2], [3, "Young cat", 4], [7, "Grown cat", 4.8], [14, "Mature cat", 5.4]]  // [days alive, name, pixel size]
};
const stageIdx = age => PET.stages.reduce((a, s, i) => age >= s[0] ? i : a, 0);

// Replays every day from the first pet day until today, so nothing extra is stored.
function petState() {
  const days = Object.keys(petDays).filter(k => petDays[k][0] && petDays[k][1]).sort();
  if (!days.length) return { phase: "none" };
  const td = iso(today), done = new Set(days);
  let phase = "alive", age = 0, miss = 0, run = 0, diedOn = null, n = 1;
  for (let d = new Date(days[0] + "T00:00"); iso(d) <= td; d.setDate(d.getDate() + 1)) {
    const k = iso(d), ok = done.has(k);
    if (!ok && k === td) break;                       // today is still open, not a miss yet
    if (phase === "alive") {
      if (ok) { age++; miss = 0 }
      else if (++miss >= PET.dieAfterMissed) { phase = "dead"; diedOn = k; run = 0 }
    } else if (ok) {                                   // dead: count days in a row
      if (++run >= PET.reviveDays) { phase = "alive"; age = 1; miss = 0; run = 0; n++ }
    } else run = 0;
  }
  return { phase, age, miss, run, diedOn, n, todayDone: done.has(td) };
}

/* PET END */


/* =====================================================================
   PIXEL CAT: sprite drawn from a 23x29 grid, plus cute / funny motion
   ===================================================================== */
const REDUCE = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
const CAT_ROWS = [
  "..OO............OO.....",
  ".OalO..........OlaO....",
  ".ObalO........OlabO....",
  ".OpbaaOOOOOOOOOabpO....",
  ".OppbOlllllllllOppO....",
  ".OppOlaaaaaaaaalOpO....",
  ".OpOlaaaaaaaaaaalOO....",
  ".OOlaaaaaaaaaaaaalO....",
  ".OlaaaaaaaacccaaaalO...",
  ".OlaaaaaOwcccccOwalO...",
  ".OlaaaaaOOcccccOOalO...",
  "OaaaaaacOOcccccOOcaaO..",
  "OaaaaOOOggcccpcggOOaO..",
  "OaaaaaccccOccOcOcccaO..",
  "OdaaaOOOcccOOcOccOOdO..",
  ".Oddcccccccccccccc.O...",
  "..OO...cccccccccc.O.OO.",
  "....OOOggggggggggO.OwwO",
  "...OdggOOOOOOOOOO..OccO",
  "..OlaccggggggggggO.OdaO",
  "..OlaacccccccccccO.OdaO",
  "..OlaaaacccccccccaOdaaO",
  ".OlaaaaaaOgcccgOadOdaaO",
  ".OlaaOdaaaOgcgOaadOdaO.",
  ".OaaaOdaaaOgggOadOaaaO.",
  ".OaaOdOgcccOgOccgOOOO..",
  ".OddddgOgccOgOcgOgO....",
  "..OddgggOggOgOggOgO....",
  "...OOOOOOOOOOOOOOOO...."
];
const CAT_PAL = { O: "#312d2a", a: "#f5ac68", c: "#ece1cd", g: "#beb6ab", l: "#ffcb99", d: "#dd8553", p: "#f9a58b", w: "#ffffff", b: "#b0634f", y: "#ffd23f", Y: "#d99a1a", s: "#7fd0ff" };
const grey = h => { const n = parseInt(h.slice(1), 16), l = Math.round(.3 * (n >> 16) + .59 * ((n >> 8) & 255) + .11 * (n & 255)); return "rgb(" + l + "," + l + "," + l + ")" };
const spriteCache = {};
// part: "body" | "tail" (the tail is its own image so it can wag). mood: happy | hungry | dead
function catSprite(part, mood, blink, crown) {
  const key = [part, mood, blink, crown].join();
  if (spriteCache[key]) return spriteCache[key];
  const g = CAT_ROWS.map(r => r.split("")), set = (x, y, ch) => { g[y][x] = ch };
  if (crown) { [7, 10, 13].forEach(x => set(x, 0, "y")); for (let x = 7; x <= 13; x++) { set(x, 1, "y"); set(x, 2, "Y") } }
  if (mood === "dead") { for (const x of [8, 15]) { set(x, 9, "O"); set(x + 1, 9, "c"); set(x, 10, "c"); set(x + 1, 10, "O"); set(x, 11, "O"); set(x + 1, 11, "c") } }
  else if (blink) { set(8, 9, "a"); set(9, 9, "c"); set(8, 10, "a"); set(9, 10, "c"); set(15, 9, "c"); set(16, 9, "a"); set(15, 10, "c"); set(16, 10, "a") }
  if (mood === "hungry") [[21, 6], [20, 7], [21, 7], [20, 8], [21, 8]].forEach(([x, y]) => set(x, y, "s"));
  const cv = document.createElement("canvas"); cv.width = 23; cv.height = 29;
  const cx = cv.getContext("2d");
  g.forEach((row, y) => row.forEach((ch, x) => {
    if (ch === ".") return;
    const tail = x >= 19 || (y >= 24 && x >= 18);
    if ((part === "tail") !== tail) return;
    cx.fillStyle = mood === "dead" && ch !== "s" ? grey(CAT_PAL[ch]) : CAT_PAL[ch];
    cx.fillRect(x, y, 1, 1);
  }));
  return (spriteCache[key] = cv.toDataURL());
}

const PET_LINES = {
  happy: ["mrrp!", "purr-fect saving!", "feed me ₱₱₱", "zoomies?", "pspsps?", "nap time?", "I love coins", "number go up!", "hehe", "meow meow"],
  hungry: ["so hungry...", "where is my fish?", "save today pls", "my tummy...", "coin? anyone?"],
  tap: ["purrrr 💗", "again again!", "meow~", "boop!", "hehe that tickles", "more pets pls"]
};
const pick = a => a[Math.floor(Math.random() * a.length)];
let petEdit = false, petSig = "";

function petRender() {
  const el = $("pet"); if (!el) return;
  const s = petState(), name = (PROF && PROF.pet_name) || "Mochi";
  let mood = "none", stage = "not born yet", msg, scale = 4, crown = false;
  if (s.phase === "none") {
    msg = "When both of you save on the same day, a kitten shows up. Keep saving every day to help it grow.";
  } else if (s.phase === "dead") {
    mood = "dead"; stage = "passed away"; scale = 4.4;
    const need = PET.reviveDays - s.run;
    msg = "No saving for " + PET.dieAfterMissed + " days. Both save " + need + " more day" + (need > 1 ? "s" : "") + " in a row to get a new kitten.";
  } else {
    const i = stageIdx(s.age), st = PET.stages[i], nx = PET.stages[i + 1], hungry = s.miss > 0 && !s.todayDone;
    mood = hungry ? "hungry" : "happy"; scale = st[2]; crown = i === PET.stages.length - 1; stage = st[1] + " · day " + s.age;
    msg = s.todayDone ? "You both saved today. 💛" : hungry ? name + " is hungry. Both save today or it will die." : "Both save today to keep " + name + " growing.";
    if (nx) msg += " " + (nx[0] - s.age) + " more day" + (nx[0] - s.age > 1 ? "s" : "") + " until it becomes a " + nx[1].toLowerCase() + ".";
  }
  const sig = [s.phase, s.age, mood, name, petEdit, s.todayDone, s.run].join("|");
  if (sig === petSig) return; petSig = sig;
  el.classList.toggle("dead", mood === "dead");
  const art = mood === "none"
    ? '<div class="petbox"><span class="yarn">🧶</span></div>'
    : '<div class="petbox"><button type="button" class="catbtn" data-pr="tap" aria-label="Pet ' + esc(name) + '"><div class="cat ' + mood + '" style="--s:' + scale + '"><div class="halo"></div><div class="cat-sh"><div class="cat-in">'
      + '<img class="cb" alt="" src="' + catSprite("body", mood, false, crown) + '" data-open="' + catSprite("body", mood, false, crown) + '" data-blink="' + (mood === "dead" ? "" : catSprite("body", mood, true, crown)) + '">'
      + '<img class="tail" alt="" src="' + catSprite("tail", mood, false, crown) + '"></div></div><div class="shadow"></div></div></button><div class="bubble" hidden></div></div>';
  const head = petEdit
    ? '<form class="rn" autocomplete="off"><input id="pName" maxlength="20" required aria-label="Cat name" value="' + esc(name) + '"><button>Save</button><button type="button" class="ghost" data-pr="cancel">Cancel</button></form>'
    : '<div class="pname"><h2>' + esc(name) + '</h2><span class="stg">' + stage + '</span><button type="button" class="ghost sm" data-pr="edit" aria-label="Rename cat">✏️</button></div>';
  el.innerHTML = art + '<div>' + head + '<div class="sub">' + msg + "</div>" + (s.n > 1 ? '<div class="sub" style="margin-top:4px">Cat number ' + s.n + "</div>" : "") + "</div>";
}

function petPlay(box, kind) {
  const inn = box && box.querySelector(".cat-in"); if (!inn || REDUCE) return;
  inn.classList.remove("hop", "spin", "wiggle", "loaf"); void inn.offsetWidth; inn.classList.add(kind);
  inn.addEventListener("animationend", () => inn.classList.remove(kind), { once: true });
}
function petHearts(box) {
  if (!box || REDUCE) return;
  for (let i = 0; i < 5; i++) {
    const h = document.createElement("span"); h.className = "heart"; h.textContent = "♥";
    h.style.left = 22 + Math.random() * 56 + "%"; h.style.animationDelay = i * 90 + "ms"; box.appendChild(h);
    setTimeout(() => h.remove(), 1800);
  }
}
function petSay(box, text) {
  const b = box && box.querySelector(".bubble"); if (!b) return;
  b.textContent = text; b.hidden = false; b.style.animation = "none"; void b.offsetWidth; b.style.animation = "";
  clearTimeout(b._t); b._t = setTimeout(() => { b.hidden = true }, 2600);
}

$("pet").addEventListener("click", e => {
  const b = e.target.closest("[data-pr]"); if (!b) return; const a = b.dataset.pr;
  if (a === "tap") { const box = b.closest(".petbox"); petPlay(box, "hop"); petHearts(box); petSay(box, pick(PET_LINES.tap)) }
  else if (a === "edit") { petEdit = true; petSig = ""; petRender(); const i = $("pName"); if (i) { i.focus(); i.select() } }
  else if (a === "cancel") { petEdit = false; petSig = ""; petRender() }
});
$("pet").addEventListener("submit", async e => {
  e.preventDefault();
  const v = $("pName").value.trim().slice(0, 20); if (!v) return;
  const { error } = await db.from("profiles").update({ pet_name: v }).eq("id", U.id);
  if (error) return toast(errText(error));
  PROF.pet_name = v; petEdit = false; petSig = ""; petRender(); toast("Your cat is now called " + v + " 🐾");
});

// Random tricks + speech bubbles, and blinking
(function life() {
  setTimeout(() => {
    const box = document.querySelector("#pet .petbox"), c = box && box.querySelector(".cat");
    if (c && !c.classList.contains("dead") && document.visibilityState === "visible" && !REDUCE) {
      const hungry = c.classList.contains("hungry");
      petPlay(box, hungry ? "wiggle" : pick(["hop", "spin", "wiggle", "loaf"]));
      if (Math.random() < .7) petSay(box, pick(hungry ? PET_LINES.hungry : PET_LINES.happy));
      if (!hungry && Math.random() < .3) petHearts(box);
    }
    life();
  }, 4500 + Math.random() * 4000);
})();
(function blink() {
  setTimeout(() => {
    const cb = document.querySelector("#pet .cb");
    if (cb && cb.dataset.blink && !REDUCE) { cb.src = cb.dataset.blink; setTimeout(() => { cb.src = cb.dataset.open }, 140) }
    blink();
  }, 2600 + Math.random() * 2400);
})();

// new day -> refresh the calendar highlights
setInterval(() => {
  const n = new Date();
  if (iso(n) !== iso(today)) { today = n; if (PROF && !$("app").classList.contains("hide")) render() }
}, 30000);

boot().catch(err => { show("auth"); say("aMsg", "Could not connect: " + errText(err)); console.error(err) });

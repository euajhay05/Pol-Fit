/* Pol Fit: personal fitness dashboard. Data comes from Apple Health via a nightly iOS Shortcut. */
(() => {
  'use strict';

  const SUPABASE_URL = 'https://lufmszmhflmecvpislwy.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_z8a0uQ0ri_txFoxzPvYV2A_4xRG44N-';
  const FN_URL = `${SUPABASE_URL}/functions/v1/polfit`;
  const TZ = 'Asia/Manila';
  const K_TOKEN = 'polfit_access_token', K_REFRESH = 'polfit_refresh_token', K_EXP = 'polfit_expires_at';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d = 0) => (n === null || n === undefined || isNaN(n)) ? '' : Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });

  /* ---------- dates (Manila) ---------- */
  const dayStr = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
  const today = () => dayStr(new Date());
  const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00+08:00'); d.setUTCDate(d.getUTCDate() + n); return dayStr(d); };
  const dow = (ymd) => new Date(ymd + 'T12:00:00+08:00').getUTCDay(); // 0 Sunday
  const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00+08:00') - new Date(a + 'T12:00:00+08:00')) / 86400000);
  const DAYS_TL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const niceDay = (ymd) => { const [, m, d] = ymd.split('-').map(Number); return `${DAYS_TL[dow(ymd)]}, ${MONTHS[m - 1]} ${d}`; };
  const weekStart = (ymd) => addDays(ymd, -((dow(ymd) + 6) % 7)); // Monday

  /* ---------- auth ---------- */
  let token = null;
  const store = window.localStorage;
  function saveSession(s) {
    token = s.access_token;
    store.setItem(K_TOKEN, s.access_token);
    if (s.refresh_token) store.setItem(K_REFRESH, s.refresh_token);
    store.setItem(K_EXP, String(Date.now() + (Number(s.expires_in) || 3600) * 1000));
  }
  function clearSession() { token = null; [K_TOKEN, K_REFRESH, K_EXP].forEach((k) => store.removeItem(k)); }
  async function signIn(email, password) {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (!r.ok) throw new Error('Wrong email or password.');
    saveSession(await r.json());
  }
  async function refresh() {
    const rt = store.getItem(K_REFRESH);
    if (!rt) return false;
    const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: rt }),
    });
    if (!r.ok) { clearSession(); return false; }
    saveSession(await r.json());
    return true;
  }
  async function ensureSession() {
    const t = store.getItem(K_TOKEN), exp = Number(store.getItem(K_EXP));
    if (t && exp && Date.now() < exp - 60000) { token = t; return true; }
    return refresh();
  }
  function uid() {
    try { let s = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return JSON.parse(atob(s)).sub; } catch { return null; }
  }
  async function api(path, opts = {}) {
    const build = () => ({ ...opts, headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    let r = await fetch(path.startsWith('http') ? path : `${SUPABASE_URL}/rest/v1/${path}`, build());
    if (r.status === 401 && await refresh()) r = await fetch(path.startsWith('http') ? path : `${SUPABASE_URL}/rest/v1/${path}`, build());
    return r;
  }
  async function fn(action, body = {}) {
    const r = await api(`${FN_URL}?action=${action}`, { method: 'POST', body: JSON.stringify({ action, ...body }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Something went wrong on the server.');
    return j;
  }

  /* ---------- state ---------- */
  const S = { profile: null, days: [], runs: [], weighs: [], notes: [], photo: {} };

  async function loadAll() {
    const me = uid();
    const from = addDays(today(), -120);
    const [p, d, r, w, n] = await Promise.all([
      api(`polfit_profile?select=*&user_id=eq.${me}`).then((x) => x.json()),
      api(`polfit_daily_health?select=*&day=gte.${from}&order=day.asc`).then((x) => x.json()),
      api(`polfit_runs?select=*&day=gte.${addDays(today(), -62)}&order=started_at.asc`).then((x) => x.json()),
      api(`polfit_weigh_ins?select=*&order=day.asc,created_at.asc`).then((x) => x.json()),
      api(`polfit_coach_notes?select=*&day=gte.${addDays(today(), -8)}&order=created_at.desc`).then((x) => x.json()),
    ]);
    if (!Array.isArray(p)) throw new Error('Could not load your data.');
    if (!p.length) {
      const c = await api('polfit_profile', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ user_id: me }) });
      S.profile = (await c.json())[0];
    } else S.profile = p[0];
    S.days = Array.isArray(d) ? d : [];
    S.runs = Array.isArray(r) ? r : [];
    S.weighs = Array.isArray(w) ? w : [];
    S.notes = Array.isArray(n) ? n : [];
    loadPhotos();
  }

  /* scale photos live in the private polfit-scale folder; signed links last 6 hours */
  async function loadPhotos() {
    const paths = S.weighs.map((x) => x.photo_path).filter((x) => x && !S.photo[x]);
    if (!paths.length) return;
    try {
      const r = await api(`${SUPABASE_URL}/storage/v1/object/sign/polfit-scale`, { method: 'POST', body: JSON.stringify({ expiresIn: 21600, paths }) });
      const j = await r.json();
      if (!Array.isArray(j)) return;
      j.forEach((x) => { if (x && x.signedURL) S.photo[x.path] = x.signedURL.startsWith('http') ? x.signedURL : `${SUPABASE_URL}/storage/v1${x.signedURL}`; });
      renderWeightTab();
    } catch (e) { /* thumbnails stay as icons */ }
  }

  /* ---------- derived ---------- */
  function weightSeries() {
    // weigh_ins first; MyFitnessPal weight from daily rows fills days with no weigh in
    const map = new Map();
    S.days.forEach((d) => { if (d.weight_kg) map.set(d.day, Number(d.weight_kg)); });
    S.weighs.forEach((w) => map.set(w.day, Number(w.kg)));
    return [...map.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([day, kg]) => ({ day, kg }));
  }
  const dayRow = (ymd) => S.days.find((d) => d.day === ymd) || null;

  /* ---------- render ---------- */
  let tab = 'Home';
  const TITLES = { Home: 'Hi Pol', Week: 'This week', Weight: 'Weight' };

  function setTab(t) {
    if (t === 'Me') { openSettings(); return; }
    tab = t;
    ['Home', 'Week', 'Weight'].forEach((k) => $('tab' + k).classList.toggle('hidden', k !== t));
    document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    $('pageTitle').textContent = TITLES[t];
    $('subLine').textContent = t === 'Home' ? subLine() : '';
    window.scrollTo(0, 0);
  }

  function subLine() {
    const p = S.profile;
    if (!p) return '';
    const wk = S.runs.filter((r) => r.day >= weekStart(today())).length;
    const left = Math.max(0, p.runs_per_week - wk);
    return left ? `${left} more run${left > 1 ? 's' : ''} to hit your week` : 'Weekly runs done. Nice.';
  }

  function renderAll() {
    $('todayLabel').textContent = niceDay(today());
    $('subLine').textContent = tab === 'Home' ? subLine() : '';
    renderAlerts(); renderHome(); renderWeek(); renderWeightTab();
    const ls = S.profile && S.profile.last_sync_at;
    $('syncInfo').textContent = ls ? `Last sync ${new Date(ls).toLocaleString('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : '';
  }

  function renderAlerts() {
    const out = [];
    const p = S.profile;
    if (!p.sync_code_hash) {
      out.push(`<div class="alert"><i class="ti ti-plug lime"></i><div>Health sync is not set up yet. <button data-act="settings">Set it up</button></div></div>`);
    } else {
      const y = addDays(today(), -1);
      const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }).format(new Date()));
      if (!dayRow(y) && !dayRow(today()) && hour >= 5) {
        out.push(`<div class="alert warn"><i class="ti ti-alert-triangle"></i><div>No data came in last night. Check if your Shortcut ran.</div></div>`);
      }
    }
    $('alerts').innerHTML = out.join('');
  }

  /* weight status shared by Home and Weight tabs */
  function weightInfo() {
    const p = S.profile, ws = weightSeries();
    const goal = Number(p.goal_kg), goalDate = p.goal_date, finalGoal = Number(p.final_goal_kg);
    const left = daysBetween(today(), goalDate);
    const info = { ws, goal, goalDate, finalGoal, left, last: null, activeGoal: goal, tag: '<span class="tag dim">Need more data</span>', detail: '', pct: 0 };
    if (!ws.length) return info;
    const last = ws[ws.length - 1], first = ws[0];
    info.last = last;
    info.activeGoal = (left <= 0 || last.kg <= goal) ? finalGoal : goal;
    const start = first.kg;
    info.pct = start > info.activeGoal ? Math.max(0, Math.min(100, ((start - last.kg) / (start - info.activeGoal)) * 100)) : (last.kg <= info.activeGoal ? 100 : 0);
    const weekAgo = [...ws].reverse().find((x) => daysBetween(x.day, last.day) >= 6);
    const needPerWeek = left > 0 ? Math.max(0, (last.kg - goal) / (left / 7)) : 0;
    if (weekAgo) {
      const lost = weekAgo.kg - last.kg;
      const perWeek = lost / (daysBetween(weekAgo.day, last.day) / 7);
      info.detail = `${lost >= 0 ? fmt(lost, 1) + ' kg down' : fmt(-lost, 1) + ' kg up'} this week, need ${fmt(needPerWeek, 1)}`;
      const span = daysBetween(first.day, goalDate);
      const planned = span > 0 ? first.kg - (first.kg - goal) * Math.min(1, daysBetween(first.day, last.day) / span) : goal;
      if (last.kg <= planned - 0.5 || perWeek >= needPerWeek + 0.3) info.tag = '<span class="tag">Ahead</span>';
      else if (last.kg <= planned + 0.3 || perWeek >= needPerWeek) info.tag = '<span class="tag">On track</span>';
      else info.tag = '<span class="tag late">Behind</span>';
    } else if (left > 0) {
      info.detail = `Need ${fmt(needPerWeek, 1)} kg down per week`;
    }
    return info;
  }
  const goalDateTxt = (d) => `${MONTHS[Number(d.slice(5, 7)) - 1]} ${Number(d.slice(8))}`;

  function gauge(pct, big, small) {
    const len = 236, off = (len * (1 - pct / 100)).toFixed(1);
    return `<svg viewBox="0 0 200 116" width="100%" height="124" role="img" aria-label="${esc(big)} ${esc(small)}">
      <path d="M25 104 A75 75 0 0 1 175 104" fill="none" stroke="var(--track)" stroke-width="14" stroke-linecap="round"/>
      <path d="M25 104 A75 75 0 0 1 175 104" fill="none" stroke="var(--lime)" stroke-width="14" stroke-linecap="round" stroke-dasharray="${len}" stroke-dashoffset="${off}"/>
      <text x="100" y="90" text-anchor="middle" style="font-family:'Space Grotesk',sans-serif;font-size:32px;font-weight:700;fill:#fff">${esc(big)}</text>
      <text x="100" y="110" text-anchor="middle" style="font-size:12px;fill:var(--dim)">${esc(small)}</text>
    </svg>`;
  }

  function ring(pct, label, big, small) {
    const c = 2 * Math.PI * 76, off = (c * (1 - Math.min(100, pct) / 100)).toFixed(1);
    return `<svg width="190" height="190" viewBox="0 0 190 190" role="img" aria-label="${esc(label)} ${esc(big)}">
      <circle cx="95" cy="95" r="76" fill="none" stroke="var(--card)" stroke-width="13"/>
      <circle cx="95" cy="95" r="76" fill="none" stroke="var(--lime)" stroke-width="13" stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off}" transform="rotate(-90 95 95)"/>
      <text x="95" y="78" text-anchor="middle" style="font-size:12px;fill:var(--dim)">${esc(label)}</text>
      <text x="95" y="110" text-anchor="middle" style="font-family:'Space Grotesk',sans-serif;font-size:34px;font-weight:700;fill:#fff">${esc(big)}</text>
      <text x="95" y="132" text-anchor="middle" style="font-size:12px;fill:var(--dim)">${esc(small)}</text>
    </svg>`;
  }

  function longestThisMonth() {
    const m = today().slice(0, 7);
    return S.runs.filter((r) => r.day.startsWith(m)).reduce((a, r) => Math.max(a, Number(r.km) || 0), 0);
  }
  const sleepTxt = (min) => `${Math.floor(min / 60)}h ${Math.round(min % 60)}m`;

  function renderHome() {
    const p = S.profile, w = weightInfo(), y = addDays(today(), -1), yr = dayRow(y);
    const longest = longestThisMonth();
    const leftTxt = w.left > 0 ? `${w.left} days left` : 'Goal date passed';

    const hero = w.last
      ? `<div class="rowb" style="align-items:flex-start"><div><p style="font-size:13px">Weight now</p><p class="kg num">${fmt(w.last.kg, 1)}<small> kg</small></p></div><div class="ico"><i class="ti ti-scale"></i></div></div>
         <p style="margin-top:8px;font-size:13px">Goal ${fmt(w.activeGoal, 0)} kg by ${goalDateTxt(w.goalDate)}</p>
         <p style="margin-top:2px;font-size:13px">${esc(w.detail || leftTxt)}</p>`
      : `<div class="rowb" style="align-items:flex-start"><div><p style="font-size:13px">Weight now</p><p class="kg num">Not yet</p></div><div class="ico"><i class="ti ti-scale"></i></div></div>
         <p style="margin-top:8px;font-size:13px">Goal ${fmt(w.goal, 0)} kg by ${goalDateTxt(w.goalDate)}</p>
         <p style="margin-top:2px;font-size:13px">Log your first weigh in to start.</p>`;

    let kcalV = '', kcalSub = 'no data', kcalCls = '';
    if (yr && yr.kcal_eaten !== null) {
      kcalV = fmt(yr.kcal_eaten);
      const diff = yr.kcal_eaten - p.kcal_goal;
      kcalSub = diff > 0 ? `${fmt(diff)} over` : `${fmt(-diff)} under`;
      kcalCls = diff > 100 ? 'red' : 'lime';
    }
    let protV = '', protSub = 'no data', protCls = '';
    if (yr && yr.protein_g !== null) {
      protV = fmt(yr.protein_g);
      const short = p.protein_goal - yr.protein_g;
      protSub = short > 0 ? `${fmt(short)} g short` : 'goal hit';
      protCls = short > 0 ? 'amber' : 'lime';
    }
    const sr = [...S.days].reverse().find((d) => d.sleep_min) || null;

    $('tabHome').innerHTML = `
      <div class="hero-row">
        <div class="hero">${hero}<button class="pillbtn" data-act="log">Log weight <i class="ti ti-arrow-right"></i></button></div>
        <div class="side"><div><p class="muted">Road to</p><p class="big num">10K</p></div>
          <div><p class="num" style="margin:0;font-size:18px;font-weight:700">${fmt(longest, 1)} <span class="dim" style="font-size:13px">/ 10 km</span></p>
          <div class="bar"><div style="width:${Math.min(100, longest * 10).toFixed(0)}%"></div></div>
          <p class="muted" style="margin-top:6px">Longest run this month</p></div></div>
      </div>
      <div class="card">
        <div class="rowb"><h3>Goal progress</h3>${w.tag}</div>
        ${gauge(w.pct, `${Math.round(w.pct)}%`, w.left > 0 ? `${w.left} days to ${goalDateTxt(w.goalDate)}` : 'goal date passed')}
        <div class="t3" style="margin-top:6px">
          <div class="st"><i class="ti ti-flame"></i><p class="muted">Calories</p><b>${kcalV || '0'}</b><span class="muted ${kcalCls}">${esc(kcalSub)}</span></div>
          <div class="st sep"><i class="ti ti-meat"></i><p class="muted">Protein</p><b>${protV ? protV + 'g' : '0'}</b><span class="muted ${protCls}">${esc(protSub)}</span></div>
          <div class="st"><i class="ti ti-moon"></i><p class="muted">Sleep</p><b>${sr ? sleepTxt(sr.sleep_min) : '0'}</b><span class="muted">${sr ? 'last night' : 'no data'}</span></div>
        </div>
        <p class="muted" style="text-align:center;margin-top:10px">Calories and protein are from yesterday</p>
      </div>
      <div class="card coach" id="coachCard"></div>`;
    renderCoach();
  }

  let coachLoading = false;
  function renderCoach() {
    const el = $('coachCard');
    if (!el) return;
    const n = S.notes.find((x) => x.kind === 'daily' && x.day === today() && (x.body || '').trim());
    const timeTxt = n ? new Date(n.created_at).toLocaleTimeString('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) : '';
    let body;
    if (n) body = esc(n.body);
    else if (coachLoading) body = '<span class="spin"></span> Writing today\'s insight...';
    else if (!S.days.length && !S.weighs.length) body = 'No data yet. Once your Health sync is set up, your daily insight shows up here every morning.';
    else body = 'No insight yet today.';
    el.innerHTML = `<p class="head"><i class="ti ti-message-circle"></i>Coach${timeTxt ? ', ' + esc(timeTxt) : ''}</p><p class="body">${body}</p>`;
  }

  async function loadCoach() {
    if (S.notes.find((x) => x.kind === 'daily' && x.day === today() && (x.body || '').trim())) return;
    if (!S.days.length && !S.weighs.length) return;
    coachLoading = true; renderCoach();
    try {
      const j = await fn('coach', { kind: 'daily' });
      if (j.note) S.notes.unshift({ kind: 'daily', day: today(), body: j.note, created_at: new Date().toISOString() });
    } catch (e) { console.warn(e); }
    coachLoading = false; renderCoach();
    if (dow(today()) === 0 && !S.notes.find((x) => x.kind === 'weekly' && x.day === today() && (x.body || '').trim())) {
      try {
        const j = await fn('coach', { kind: 'weekly' });
        if (j.note) S.notes.unshift({ kind: 'weekly', day: today(), body: j.note, created_at: new Date().toISOString() });
        renderWeek();
      } catch (e) { console.warn(e); }
    }
  }

  function renderWeek() {
    const p = S.profile, t = today(), ws = weekStart(t);
    const wkRuns = S.runs.filter((r) => r.day >= ws);
    const wkKm = wkRuns.reduce((a, r) => a + (Number(r.km) || 0), 0);
    const wkDays = S.days.filter((d) => d.day >= ws);
    const avg = (rows, k) => { const v = rows.map((d) => d[k]).filter((x) => x !== null && x !== undefined); return v.length ? v.reduce((a, b) => a + Number(b), 0) / v.length : null; };
    const aK = avg(wkDays, 'kcal_eaten'), aS = avg(wkDays, 'steps'), aSl = avg(wkDays, 'sleep_min');

    const labels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
    let bars = '';
    for (let i = 0; i < 7; i++) {
      const day = addDays(ws, i), r = dayRow(day), k = r && r.kcal_eaten !== null ? Number(r.kcal_eaten) : 0;
      const h = Math.min(100, (k / (p.kcal_goal * 1.25)) * 100);
      const cls = day === addDays(t, -1) ? 'today' : (k > p.kcal_goal ? 'over' : '');
      bars += `<div class="${cls}" style="height:${h.toFixed(0)}%" title="${esc(niceDay(day))}: ${fmt(k)} kcal"></div>`;
    }

    const recent = [...S.runs].reverse().slice(0, 5);
    const runsHtml = recent.length ? recent.map((r) => `<div class="item"><div class="ic"><i class="ti ti-run"></i></div>
      <div style="flex:1"><p style="font-size:14px;font-weight:600">${esc(niceDay(r.day))}</p>
      <p class="muted">${fmt(r.km, 2)} km${r.minutes ? ', ' + fmt(r.minutes) + ' min' : ''}${r.active_kcal ? ', ' + fmt(r.active_kcal) + ' kcal' : ''}</p></div>
      <div class="ok"><i class="ti ti-check"></i></div></div>`).join('') : '<p class="empty">No runs yet. They show up here after your Health sync.</p>';

    $('tabWeek').innerHTML = `
      <div style="display:flex;justify-content:center;margin:4px 0 14px">${ring((wkRuns.length / Math.max(1, p.runs_per_week)) * 100, 'Runs this week', `${fmt(wkKm, 1)} km`, `${wkRuns.length} / ${p.runs_per_week} runs`)}</div>
      <div class="t3" style="margin-bottom:12px">
        <div class="tile st"><i class="ti ti-flame"></i><p class="muted">Avg kcal</p><b>${aK !== null ? fmt(aK) : '0'}</b></div>
        <div class="tile st"><i class="ti ti-shoe"></i><p class="muted">Avg steps</p><b>${aS !== null ? fmt(aS) : '0'}</b></div>
        <div class="tile st"><i class="ti ti-moon"></i><p class="muted">Avg sleep</p><b>${aSl !== null ? sleepTxt(aSl) : '0'}</b></div>
      </div>
      <div class="card">
        <div class="rowb"><h3 style="margin:0">Calories per day</h3><span class="muted">goal ${fmt(p.kcal_goal)}</span></div>
        <div class="bars">${bars}</div>
        <div class="blabels">${labels.map((l) => `<span>${l}</span>`).join('')}</div>
      </div>
      ${recapHtml()}
      <div class="sec"><h3>Recent runs</h3></div>
      ${runsHtml}`;
  }

  function recapHtml() {
    const t = today();
    const lastSun = addDays(t, -dow(t));
    const from = addDays(lastSun, -6);
    const days = S.days.filter((d) => d.day >= from && d.day <= lastSun);
    const runs = S.runs.filter((r) => r.day >= from && r.day <= lastSun);
    const note = S.notes.find((x) => x.kind === 'weekly' && x.day === lastSun);
    if (!days.length && !runs.length && !note) return '';
    const avg = (k) => { const v = days.map((d) => d[k]).filter((x) => x !== null && x !== undefined); return v.length ? v.reduce((a, b) => a + Number(b), 0) / v.length : null; };
    const ws = weightSeries().filter((w) => w.day <= lastSun && w.day >= addDays(from, -1));
    let wTxt = 'none';
    if (ws.length >= 2) { const ch = ws[ws.length - 1].kg - ws[0].kg; wTxt = ch <= 0 ? `${fmt(-ch, 1)} kg down` : `${fmt(ch, 1)} kg up`; }
    const km = runs.reduce((a, r) => a + (Number(r.km) || 0), 0);
    const sl = avg('sleep_min'), k = avg('kcal_eaten');
    return `<div class="card">
      <div class="rowb"><h3 style="margin:0"><i class="ti ti-calendar-week lime" style="vertical-align:-2px;margin-right:4px"></i>Sunday recap</h3><span class="muted">week of ${goalDateTxt(from)}</span></div>
      <div class="t3" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-top:10px;gap:10px 12px;font-size:14px">
        <span class="dim">Weight <b style="color:#fff;font-weight:600">${esc(wTxt)}</b></span>
        <span class="dim">Runs <b style="color:#fff;font-weight:600">${runs.length}, ${fmt(km, 1)} km</b></span>
        <span class="dim">Avg kcal <b style="color:#fff;font-weight:600">${k !== null ? fmt(k) : 'none'}</b></span>
        <span class="dim">Avg sleep <b style="color:#fff;font-weight:600">${sl !== null ? sleepTxt(sl) : 'none'}</b></span>
      </div>
      ${note ? `<p style="margin:12px 0 0;font-size:14px;line-height:1.55;white-space:pre-wrap">${esc(note.body)}</p>` : ''}</div>`;
  }

  function renderWeightTab() {
    const w = weightInfo();
    if (!w.last) {
      $('tabWeight').innerHTML = `<div class="card" style="text-align:center;padding:28px 16px">
        <p class="num" style="margin:0;font-size:40px;font-weight:700">Not yet</p>
        <p class="muted" style="margin:6px 0 14px">Goal ${fmt(w.goal, 0)} kg by ${goalDateTxt(w.goalDate)}</p>
        <button class="btn btn-lime" data-act="log"><i class="ti ti-camera"></i>Log first weigh in</button></div>`;
      return;
    }
    const list = [...S.weighs].reverse().slice(0, 8).map((x) => {
      const src = x.photo_path && S.photo[x.photo_path];
      const ic = src
        ? `<button class="thumb" data-act="photo" data-id="${esc(String(x.id))}" aria-label="View scale photo"><img src="${esc(src)}" alt=""></button>`
        : `<div class="ic"><i class="ti ti-${x.photo_path || x.source === 'photo' ? 'camera' : 'scale'}"></i></div>`;
      const sub = src ? 'Scale photo, tap to view' : x.photo_path || x.source === 'photo' ? 'Scale photo' : x.source === 'health' ? 'Apple Health' : 'Typed';
      return `<div class="item">${ic}
      <div style="flex:1"><p style="font-size:14px;font-weight:600">${esc(niceDay(x.day))}</p><p class="muted">${sub}</p></div>
      <p class="num" style="font-size:18px;font-weight:700">${fmt(x.kg, 1)} kg</p></div>`;
    }).join('');
    $('tabWeight').innerHTML = `
      <div class="card">
        <div class="rowb"><p class="muted">Latest, ${esc(niceDay(w.last.day))}</p>${w.tag}</div>
        <p class="num" style="margin:6px 0 2px;font-size:44px;font-weight:700">${fmt(w.last.kg, 1)}<span class="dim" style="font-size:18px"> kg</span></p>
        <p class="muted">Goal ${fmt(w.activeGoal, 0)} kg by ${goalDateTxt(w.goalDate)}${w.detail ? '. ' + esc(w.detail) : ''}</p>
        <div style="margin-top:12px">${weightChart(w.ws.slice(-30), w.activeGoal, w.goalDate)}</div>
      </div>
      <button class="btn btn-lime" data-act="log" style="width:100%;justify-content:center;box-sizing:border-box;margin-bottom:6px"><i class="ti ti-camera"></i>Log weight</button>
      ${list ? `<div class="sec"><h3>Weigh ins</h3></div>${list}` : ''}`;
  }

  function weightChart(pts, goal, goalDate) {
    const W = 320, H = 110, pad = 8;
    const start = pts[0].day;
    const end = daysBetween(start, goalDate) > 0 ? goalDate : addDays(pts[pts.length - 1].day, 7);
    const span = Math.max(1, daysBetween(start, end));
    const kgs = pts.map((p) => p.kg).concat([goal]);
    const max = Math.max(...kgs) + 0.5, min = Math.min(...kgs) - 0.5;
    const x = (day) => pad + (W - pad * 2) * (daysBetween(start, day) / span);
    const y = (kg) => pad + (H - pad * 2) * ((max - kg) / (max - min));
    const line = pts.map((p) => `${x(p.day).toFixed(1)},${y(p.kg).toFixed(1)}`).join(' ');
    const last = pts[pts.length - 1];
    const gy = y(goal).toFixed(1);
    const proj = daysBetween(last.day, end) > 0 ? `<polyline points="${x(last.day).toFixed(1)},${y(last.kg).toFixed(1)} ${x(end).toFixed(1)},${gy}" fill="none" stroke="var(--dim)" stroke-width="1.2" stroke-dasharray="3 4"/>` : '';
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Weight trend">
      <line x1="0" y1="${gy}" x2="${W}" y2="${gy}" stroke="var(--lime)" stroke-opacity=".5" stroke-dasharray="4 4" stroke-width="1"/>
      <text x="${W - 4}" y="${Number(gy) - 5}" text-anchor="end" style="font-size:11px;fill:var(--lime)">${fmt(goal, 0)} kg</text>
      ${proj}
      <polyline points="${line}" fill="none" stroke="var(--lime)" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${x(last.day).toFixed(1)}" cy="${y(last.kg).toFixed(1)}" r="5" fill="var(--lime)"/>
    </svg>`;
  }

  /* ---------- sheets ---------- */
  function openSheet(html, onMount) {
    $('sheetRoot').innerHTML = `<div class="sheet-bg" id="sheetBg"><div class="sheet">${html}</div></div>`;
    $('sheetBg').addEventListener('click', (e) => { if (e.target.id === 'sheetBg') closeSheet(); });
    if (onMount) onMount();
  }
  function closeSheet() { $('sheetRoot').innerHTML = ''; }

  function openPhoto(id) {
    const x = S.weighs.find((w) => String(w.id) === String(id));
    const src = x && x.photo_path && S.photo[x.photo_path];
    if (!src) return;
    openSheet(`<img class="photo-full" src="${esc(src)}" alt="Scale photo">
      <div class="rowb" style="margin-top:12px"><div><p style="font-size:14px;font-weight:600">${esc(niceDay(x.day))}</p><p class="muted">Read ${fmt(x.kg, 1)} kg</p></div>
      <button class="btn" id="pClose">Close</button></div>`, () => { $('pClose').onclick = closeSheet; });
  }

  function openLogWeight() {
    openSheet(`<h2>Log weight</h2>
      <p class="muted">Snap a photo of your scale, or type it in.</p>
      <input type="file" id="wPhoto" accept="image/*" class="hidden">
      <div class="btns"><button class="btn btn-lime" id="wPhotoBtn"><i class="ti ti-camera"></i>Scale photo</button></div>
      <img id="wPrev" class="preview hidden" alt="">
      <p class="muted" id="wStatus"></p>
      <label class="field"><span>Weight (kg)</span><input id="wKg" type="number" inputmode="decimal" step="0.1" min="30" max="250" placeholder="88.4"></label>
      <label class="field"><span>Date</span><input id="wDay" type="date" value="${today()}" max="${today()}"></label>
      <div class="err" id="wErr"></div>
      <div class="btns"><button class="btn btn-lime" id="wSave">Save</button><button class="btn" id="wCancel">Cancel</button></div>`, () => {
      let source = 'typed', photoB64 = null;
      $('wCancel').onclick = closeSheet;
      $('wPhotoBtn').onclick = () => $('wPhoto').click();
      $('wPhoto').onchange = async (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        $('wErr').textContent = '';
        $('wStatus').innerHTML = '<span class="spin"></span> Reading your scale...';
        try {
          const { b64, url } = await shrink(f);
          $('wPrev').src = url; $('wPrev').classList.remove('hidden'); photoB64 = b64;
          const j = await fn('scale', { image_base64: b64, media_type: 'image/jpeg' });
          if (j.kg) { $('wKg').value = j.kg; source = 'photo'; $('wStatus').textContent = `Read ${fmt(j.kg, 1)} kg. Check it before you save.`; }
          else $('wStatus').textContent = 'Could not read the number. Type it in instead.';
        } catch (err) { $('wStatus').textContent = ''; $('wErr').textContent = err.message; }
      };
      $('wSave').onclick = async () => {
        const kg = Number($('wKg').value), day = $('wDay').value || today();
        if (!(kg >= 30 && kg <= 250)) { $('wErr').textContent = 'Enter your weight in kg.'; return; }
        $('wSave').disabled = true;
        let photo_path = null;
        if (photoB64) {
          $('wStatus').innerHTML = '<span class="spin"></span> Saving your photo...';
          try {
            const path = `${uid()}/${day}-${Date.now()}.jpg`;
            const blob = await (await fetch('data:image/jpeg;base64,' + photoB64)).blob();
            const up = await api(`${SUPABASE_URL}/storage/v1/object/polfit-scale/${path}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
            if (up.ok) photo_path = path;
          } catch (e) { photo_path = null; }
        }
        const r = await api('polfit_weigh_ins', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ user_id: uid(), day, kg: Math.round(kg * 10) / 10, source, photo_path }) });
        if (!r.ok) { $('wSave').disabled = false; $('wErr').textContent = 'Not saved. Try again.'; return; }
        const row = (await r.json())[0];
        S.weighs.push(row); S.weighs.sort((a, b) => a.day < b.day ? -1 : 1);
        closeSheet(); renderAll(); loadPhotos();
      };
    });
  }

  function shrink(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const max = 1280, s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const data = c.toDataURL('image/jpeg', 0.85);
        resolve({ b64: data.split(',')[1], url });
      };
      img.onerror = () => reject(new Error('Could not open that photo.'));
      img.src = url;
    });
  }

  async function sha256Hex(s) {
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
    return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  function randomCode() {
    const a = new Uint8Array(24); crypto.getRandomValues(a);
    return btoa(String.fromCharCode(...a)).replace(/\+/g, 'A').replace(/\//g, 'B').replace(/=+$/, '');
  }

  const GOAL_FIELDS = [
    { k: 'kcal_goal', icon: 'flame', label: 'Calories per day', unit: 'kcal', type: 'number', mode: 'numeric', step: '1', int: true },
    { k: 'protein_goal', icon: 'meat', label: 'Protein per day', unit: 'g', type: 'number', mode: 'numeric', step: '1', int: true },
    { k: 'goal_kg', icon: 'scale', label: 'Goal weight', unit: 'kg', type: 'number', mode: 'decimal', step: '0.1' },
    { k: 'goal_date', icon: 'calendar', label: 'Goal date', type: 'date' },
    { k: 'final_goal_kg', icon: 'flag', label: 'Final goal', unit: 'kg', type: 'number', mode: 'decimal', step: '0.1' },
    { k: 'runs_per_week', icon: 'run', label: 'Runs per week', type: 'number', mode: 'numeric', step: '1', int: true },
  ];
  function longDay(ymd) { if (!ymd) return ''; const [y, m, d] = ymd.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}`; }
  function showVal(f, v) {
    if (v === null || v === undefined || v === '') return 'Not set';
    if (f.type === 'date') return longDay(v);
    const n = f.int ? fmt(v) : fmt(v, Number(v) % 1 ? 1 : 0);
    return f.unit ? `${n} ${f.unit}` : n;
  }

  function openSettings() {
    const p = S.profile;
    const rows = GOAL_FIELDS.map((f) => `<button class="srow" data-k="${f.k}"><span class="slab"><i class="ti ti-${f.icon}"></i>${f.label}</span><span class="sval">${esc(showVal(f, p[f.k]))}<i class="ti ti-chevron-right"></i></span></button>`).join('');
    openSheet(`<div class="shead"><button class="round sm" id="sBack" aria-label="Back"><i class="ti ti-arrow-left"></i></button><h2>Settings</h2></div>
      <p class="muted slabel">Goals</p>
      <div class="sgroup">${rows}</div>
      <p class="muted slabel">Health sync</p>
      <div class="sgroup"><button class="srow" id="sSync"><span class="slab"><i class="ti ti-key"></i>Sync code</span><span class="sval">${p.sync_code_hash ? 'Set up' : 'Not set'}<i class="ti ti-chevron-right"></i></span></button></div>
      <div class="sgroup" style="margin-top:20px"><button class="srow sout" id="sOut"><span class="slab"><i class="ti ti-logout"></i>Sign out</span></button></div>`, () => {
      $('sBack').onclick = closeSheet;
      $('sOut').onclick = () => { clearSession(); closeSheet(); showLogin(); };
      $('sSync').onclick = openSyncCode;
      document.querySelectorAll('.srow[data-k]').forEach((b) => { b.onclick = () => openEditGoal(b.dataset.k); });
    });
  }

  function openEditGoal(k) {
    const f = GOAL_FIELDS.find((x) => x.k === k);
    const v = S.profile[k] ?? '';
    const input = f.type === 'date'
      ? `<input id="eVal" type="date" value="${esc(v)}">`
      : `<input id="eVal" type="number" inputmode="${f.mode}" step="${f.step}" value="${esc(v)}">`;
    openSheet(`<div class="shead"><button class="round sm" id="eBack" aria-label="Back"><i class="ti ti-arrow-left"></i></button><h2>${f.label}</h2></div>
      <label class="field"><span>${f.unit ? 'In ' + f.unit : (f.type === 'date' ? 'Pick a date' : 'Number')}</span>${input}</label>
      <div class="err" id="eErr"></div>
      <div class="btns"><button class="btn btn-lime" id="eSave">Save</button></div>`, () => {
      $('eBack').onclick = openSettings;
      $('eSave').onclick = async () => {
        let val = $('eVal').value;
        if (f.type === 'number') {
          val = Number(val);
          if (!(val > 0)) { $('eErr').textContent = 'Enter a number above 0.'; return; }
          if (f.int) val = Math.round(val);
        } else if (!val) { $('eErr').textContent = 'Pick a date.'; return; }
        $('eSave').disabled = true;
        const r = await api(`polfit_profile?user_id=eq.${uid()}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ [k]: val, updated_at: new Date().toISOString() }) });
        if (!r.ok) { $('eSave').disabled = false; $('eErr').textContent = 'Not saved. Try again.'; return; }
        S.profile = (await r.json())[0]; renderAll(); openSettings();
      };
    });
  }

  function openSyncCode() {
    const p = S.profile;
    openSheet(`<div class="shead"><button class="round sm" id="cBack" aria-label="Back"><i class="ti ti-arrow-left"></i></button><h2>Sync code</h2></div>
      <p class="muted">${p.sync_code_hash ? 'Your iPhone Shortcut uses a sync code that is already set up. Making a new one stops the old one, and you would need to paste the new one into your Shortcut.' : 'No sync code yet. Make one, then paste it into your iPhone Shortcut.'}</p>
      <div id="codeBox"></div>
      <div class="btns"><button class="btn" id="sCode"><i class="ti ti-key"></i>${p.sync_code_hash ? 'Make a new code' : 'Make sync code'}</button></div>`, () => {
      $('cBack').onclick = openSettings;
      $('sCode').onclick = async () => {
        if (S.profile.sync_code_hash && !confirm('Make a new sync code? Your old code will stop working, and you will need to paste the new one into your Shortcut.')) return;
        const code = randomCode();
        const r = await api(`polfit_profile?user_id=eq.${uid()}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ sync_code_hash: await sha256Hex(code) }) });
        if (!r.ok) { $('codeBox').innerHTML = '<p class="err">Could not make it. Try again.</p>'; return; }
        S.profile = (await r.json())[0];
        $('codeBox').innerHTML = `<p class="muted">This is your sync code. It only shows once, so copy it into your Shortcut now. Do not send it to anyone.</p>
          <div class="code" id="codeTxt">${esc(code)}</div>
          <div class="btns"><button class="btn btn-lime" id="copyCode"><i class="ti ti-copy"></i>Copy code</button><button class="btn" id="copyUrl"><i class="ti ti-link"></i>Copy sync URL</button></div>`;
        $('copyCode').onclick = () => copy(code, 'copyCode');
        $('copyUrl').onclick = () => copy(`${FN_URL}?action=sync`, 'copyUrl');
        renderAlerts();
      };
    });
  }
  async function copy(text, btnId) {
    try { await navigator.clipboard.writeText(text); $(btnId).innerHTML = '<i class="ti ti-check"></i>Copied'; }
    catch { $(btnId).textContent = 'Could not copy, select it instead'; }
  }

  /* ---------- boot ---------- */
  function showLogin() { $('appView').classList.add('hidden'); $('loginView').classList.remove('hidden'); }
  async function showApp() {
    $('loginView').classList.add('hidden'); $('appView').classList.remove('hidden');
    $('todayLabel').textContent = niceDay(today());
    $('tabHome').innerHTML = '<p class="empty"><span class="spin"></span> Loading...</p>';
    try { await loadAll(); renderAll(); setTab(tab); loadCoach(); }
    catch (e) { $('tabHome').innerHTML = `<p class="empty">${esc(e.message)}</p>`; }
  }

  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-act]');
    if (a && a.dataset.act === 'settings') openSettings();
    if (a && a.dataset.act === 'log') openLogWeight();
    if (a && a.dataset.act === 'photo') openPhoto(a.dataset.id);
    const nb = e.target.closest('.nav button');
    if (nb) setTab(nb.dataset.tab);
  });
  let syncPending = false, refreshing = false;
  async function reloadData() {
    if (refreshing) return;
    refreshing = true;
    $('syncBtn').classList.add('spinning');
    const t0 = Date.now();
    try { if (await ensureSession()) { await loadAll(); renderAll(); loadCoach(); } } catch { /* ignore */ }
    const left = 900 - (Date.now() - t0);
    if (left > 0) await new Promise((r) => setTimeout(r, left));
    $('syncBtn').classList.remove('spinning');
    refreshing = false;
  }
  $('syncBtn').onclick = () => {
    if (refreshing || syncPending) return;
    syncPending = true;
    $('syncBtn').classList.add('spinning');
    location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent('Pol Fit Sync');
    setTimeout(() => {
      if (syncPending && document.visibilityState === 'visible') { syncPending = false; $('syncBtn').classList.remove('spinning'); reloadData(); }
    }, 3000);
  };
  $('logWeightBtn').onclick = openLogWeight;
  $('settingsBtn').onclick = openSettings;
  $('loginForm').onsubmit = async (e) => {
    e.preventDefault();
    $('loginErr').textContent = ''; $('loginBtn').disabled = true;
    try { await signIn($('loginEmail').value.trim(), $('loginPass').value); showApp(); }
    catch (err) { $('loginErr').textContent = err.message; }
    $('loginBtn').disabled = false;
  };
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    if (syncPending) {
      syncPending = false;
      await new Promise((r) => setTimeout(r, 2000));
      $('syncBtn').classList.remove('spinning');
      await reloadData();
      return;
    }
    if (token && await ensureSession()) { try { await loadAll(); renderAll(); loadCoach(); } catch { /* ignore */ } }
  });

  (async () => { if (await ensureSession()) showApp(); else showLogin(); })();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();

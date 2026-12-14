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
  const DAYS_TL = ['Linggo', 'Lunes', 'Martes', 'Miyerkules', 'Huwebes', 'Biyernes', 'Sabado'];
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
    if (!r.ok) throw new Error('Mali yung email o password.');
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
    if (!r.ok) throw new Error(j.error || 'May error sa server.');
    return j;
  }

  /* ---------- state ---------- */
  const S = { profile: null, days: [], runs: [], weighs: [], notes: [] };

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
    if (!Array.isArray(p)) throw new Error('Hindi ma load yung data.');
    if (!p.length) {
      const c = await api('polfit_profile', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ user_id: me }) });
      S.profile = (await c.json())[0];
    } else S.profile = p[0];
    S.days = Array.isArray(d) ? d : [];
    S.runs = Array.isArray(r) ? r : [];
    S.weighs = Array.isArray(w) ? w : [];
    S.notes = Array.isArray(n) ? n : [];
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
  function renderAll() {
    $('todayLabel').textContent = niceDay(today());
    renderAlerts(); renderWeight(); renderCoach(); renderStats(); renderTenK(); renderRecap();
    const ls = S.profile && S.profile.last_sync_at;
    $('syncInfo').textContent = ls ? `Huling sync: ${new Date(ls).toLocaleString('en-PH', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : '';
  }

  function renderAlerts() {
    const out = [];
    const p = S.profile;
    if (!p.sync_code_hash) {
      out.push(`<div class="alert info"><i class="ti ti-plug"></i><div>Wala pang naka setup na Shortcut sync. <button data-act="settings">I setup ngayon</button></div></div>`);
    } else {
      const y = addDays(today(), -1);
      const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hour12: false }).format(new Date()));
      if (!dayRow(y) && !dayRow(today()) && hour >= 5) {
        out.push(`<div class="alert warn"><i class="ti ti-alert-triangle"></i><div>Walang dumating na data kagabi. Check mo kung tumakbo yung Shortcut.</div></div>`);
      }
    }
    $('alerts').innerHTML = out.join('');
  }

  function renderWeight() {
    const p = S.profile, ws = weightSeries();
    const goal = Number(p.goal_kg), goalDate = p.goal_date, finalGoal = Number(p.final_goal_kg);
    const left = daysBetween(today(), goalDate);
    const leftTxt = left > 0 ? `${left} araw bago ${MONTHS[Number(goalDate.slice(5, 7)) - 1]} ${Number(goalDate.slice(8))}` : `Goal ngayon: ${fmt(finalGoal, 0)} kg`;
    if (!ws.length) {
      $('weightCard').innerHTML = `<div class="row"><p class="label">Timbang</p><p class="muted">${esc(leftTxt)}</p></div>
        <p class="big num">Wala pa <small>goal ${fmt(goal, 0)} kg</small></p>
        <p class="muted">Pindutin mo yung Log weight para sa unang timbang mo.</p>`;
      return;
    }
    const last = ws[ws.length - 1];
    const activeGoal = (left <= 0 || last.kg <= goal) ? finalGoal : goal;

    // on track: compare with a straight line from the first weight to the goal on the goal date
    const first = ws[0];
    let pill = '<span class="pill dim">Kulang pa data</span>', detail = '';
    const weekAgo = [...ws].reverse().find((x) => daysBetween(x.day, last.day) >= 6);
    const needPerWeek = left > 0 ? Math.max(0, (last.kg - goal) / (left / 7)) : 0;
    if (weekAgo) {
      const lost = weekAgo.kg - last.kg;
      const perWeek = lost / (daysBetween(weekAgo.day, last.day) / 7);
      detail = `${lost >= 0 ? fmt(lost, 1) + ' kg bawas' : fmt(-lost, 1) + ' kg dagdag'} this week, need ${fmt(needPerWeek, 1)}`;
      const span = daysBetween(first.day, goalDate);
      const planned = span > 0 ? first.kg - (first.kg - goal) * Math.min(1, daysBetween(first.day, last.day) / span) : goal;
      if (last.kg <= planned - 0.5 || perWeek >= needPerWeek + 0.3) pill = '<span class="pill good">Advance</span>';
      else if (last.kg <= planned + 0.3 || perWeek >= needPerWeek) pill = '<span class="pill good">On track</span>';
      else pill = '<span class="pill warn">Late</span>';
    } else if (left > 0) {
      detail = `Need ${fmt(needPerWeek, 1)} kg bawas kada linggo`;
    }

    $('weightCard').innerHTML = `<div class="row"><p class="label">Timbang</p><p class="muted">${esc(leftTxt)}</p></div>
      <p class="big num">${fmt(last.kg, 1)} kg <small>goal ${fmt(activeGoal, 0)} kg</small></p>
      ${weightChart(ws.slice(-30), activeGoal, goalDate)}
      <div class="row" style="align-items:center;margin-top:8px">${pill}<span class="muted">${esc(detail)}</span></div>`;
  }

  function weightChart(pts, goal, goalDate) {
    const W = 320, H = 80, pad = 6;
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
    const proj = daysBetween(last.day, end) > 0 ? `<polyline points="${x(last.day).toFixed(1)},${y(last.kg).toFixed(1)} ${x(end).toFixed(1)},${gy}" fill="none" stroke="oklch(0.6 0.01 150)" stroke-width="1" stroke-dasharray="3 4"/>` : '';
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" role="img" aria-label="Weight trend">
      <line x1="0" y1="${gy}" x2="${W}" y2="${gy}" stroke="oklch(0.55 0.14 150)" stroke-dasharray="4 4" stroke-width="1"/>
      <text x="${W - 4}" y="${Number(gy) - 4}" text-anchor="end">${fmt(goal, 0)} kg</text>
      ${proj}
      <polyline points="${line}" fill="none" stroke="oklch(0.5 0.15 150)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>
      <circle cx="${x(last.day).toFixed(1)}" cy="${y(last.kg).toFixed(1)}" r="4" fill="oklch(0.5 0.15 150)"/>
    </svg>`;
  }

  let coachLoading = false;
  function renderCoach() {
    const n = S.notes.find((x) => x.kind === 'daily' && x.day === today());
    const timeTxt = n ? new Date(n.created_at).toLocaleTimeString('en-PH', { timeZone: TZ, hour: 'numeric', minute: '2-digit' }) : '';
    let body;
    if (n) body = esc(n.body);
    else if (coachLoading) body = '<span class="spin"></span> Sinusulat ko pa yung insight mo ngayon...';
    else if (!S.days.length && !S.weighs.length) body = 'Wala pang data. Pag na setup na yung Shortcut, dito lalabas yung insight ko kada umaga.';
    else body = 'Wala pang insight ngayon.';
    $('coachCard').innerHTML = `<p class="head"><i class="ti ti-message-circle"></i>Coach${timeTxt ? ', ' + esc(timeTxt) : ''}</p><p class="body">${body}</p>`;
  }

  async function loadCoach() {
    if (S.notes.find((x) => x.kind === 'daily' && x.day === today())) return;
    if (!S.days.length && !S.weighs.length) return;
    coachLoading = true; renderCoach();
    try {
      const j = await fn('coach', { kind: 'daily' });
      if (j.note) S.notes.unshift({ kind: 'daily', day: today(), body: j.note, created_at: new Date().toISOString() });
    } catch (e) { console.warn(e); }
    coachLoading = false; renderCoach();
    if (dow(today()) === 0 && !S.notes.find((x) => x.kind === 'weekly' && x.day === today())) {
      try {
        const j = await fn('coach', { kind: 'weekly' });
        if (j.note) S.notes.unshift({ kind: 'weekly', day: today(), body: j.note, created_at: new Date().toISOString() });
        renderRecap();
      } catch (e) { console.warn(e); }
    }
  }

  function renderStats() {
    const p = S.profile, y = addDays(today(), -1);
    const yr = dayRow(y);
    const ws = weekStart(today());
    const wkRuns = S.runs.filter((r) => r.day >= ws);
    const wkKm = wkRuns.reduce((a, r) => a + (Number(r.km) || 0), 0);
    const runsTone = wkRuns.length >= p.runs_per_week ? 't-good' : '';

    let kcalV = 'Wala pa', kcalSub = `goal ${fmt(p.kcal_goal)}`, kcalTone = '';
    if (yr && yr.kcal_eaten !== null) {
      kcalV = fmt(yr.kcal_eaten);
      const diff = yr.kcal_eaten - p.kcal_goal;
      kcalSub = diff > 0 ? `${fmt(diff)} over ${fmt(p.kcal_goal)}` : `${fmt(-diff)} under ${fmt(p.kcal_goal)}`;
      kcalTone = diff > 100 ? 't-bad' : 't-good';
    }
    let protV = 'Wala pa', protTone = '';
    if (yr && yr.protein_g !== null) { protV = `${fmt(yr.protein_g)} g`; protTone = yr.protein_g >= p.protein_goal ? 't-good' : 't-warn'; }

    const sr = [...S.days].reverse().find((d) => d.sleep_min) || null;
    const sleepV = sr ? `${Math.floor(sr.sleep_min / 60)}h ${sr.sleep_min % 60}m` : 'Wala pa';
    const stepsRow = yr && yr.steps !== null ? yr : null;

    $('statGrid').innerHTML = `
      <div class="stat"><p class="label">Takbo ngayong linggo</p><p class="v num ${runsTone}">${wkRuns.length} / ${p.runs_per_week}</p><p class="muted">${fmt(wkKm, 1)} km</p></div>
      <div class="stat"><p class="label">Calories kahapon</p><p class="v num">${kcalV}</p><p class="muted ${kcalTone}">${esc(kcalSub)}</p></div>
      <div class="stat"><p class="label">Protein kahapon</p><p class="v num ${protTone}">${protV}</p><p class="muted">goal ${fmt(p.protein_goal)} g</p></div>
      <div class="stat"><p class="label">Tulog</p><p class="v num">${sleepV}</p><p class="muted">${stepsRow ? fmt(stepsRow.steps) + ' steps kahapon' : ''}</p></div>`;
  }

  function renderTenK() {
    const m = today().slice(0, 7);
    const longest = S.runs.filter((r) => r.day.startsWith(m)).reduce((a, r) => Math.max(a, Number(r.km) || 0), 0);
    const pct = Math.min(100, (longest / 10) * 100);
    $('tenkCard').innerHTML = `<div class="row"><p class="label">Daan sa 10K</p><p class="num" style="margin:0;font-weight:700">${fmt(longest, 1)} / 10 km</p></div>
      <div class="bar"><div style="width:${pct.toFixed(0)}%"></div></div>
      <p class="muted" style="margin:8px 0 0">${longest >= 10 ? 'Nagawa mo na yung 10K ngayong buwan.' : 'Pinaka mahabang takbo ngayong buwan'}</p>`;
  }

  function renderRecap() {
    const t = today();
    const lastSun = addDays(t, -dow(t));
    const from = addDays(lastSun, -6);
    const days = S.days.filter((d) => d.day >= from && d.day <= lastSun);
    const runs = S.runs.filter((r) => r.day >= from && r.day <= lastSun);
    const note = S.notes.find((x) => x.kind === 'weekly' && x.day === lastSun);
    if (!days.length && !runs.length && !note) { $('recapCard').classList.add('hidden'); return; }
    $('recapCard').classList.remove('hidden');
    const avg = (k) => { const v = days.map((d) => d[k]).filter((x) => x !== null && x !== undefined); return v.length ? v.reduce((a, b) => a + Number(b), 0) / v.length : null; };
    const ws = weightSeries().filter((w) => w.day <= lastSun);
    const inWeek = ws.filter((w) => w.day >= addDays(from, -1));
    let wTxt = 'Wala';
    if (inWeek.length >= 2) { const ch = inWeek[inWeek.length - 1].kg - inWeek[0].kg; wTxt = ch <= 0 ? `bawas ${fmt(-ch, 1)} kg` : `dagdag ${fmt(ch, 1)} kg`; }
    const km = runs.reduce((a, r) => a + (Number(r.km) || 0), 0);
    const sl = avg('sleep_min');
    const [, mm, dd] = lastSun.split('-').map(Number);
    $('recapCard').innerHTML = `<p class="label"><i class="ti ti-calendar-week" style="vertical-align:-2px;margin-right:4px"></i>Sunday recap, ${MONTHS[mm - 1]} ${dd}</p>
      <div class="recap">
        <span>Timbang <b>${esc(wTxt)}</b></span>
        <span>Takbo <b>${runs.length}, ${fmt(km, 1)} km</b></span>
        <span>Avg kcal <b>${avg('kcal_eaten') !== null ? fmt(avg('kcal_eaten')) : 'Wala'}</b></span>
        <span>Avg tulog <b>${sl !== null ? `${Math.floor(sl / 60)}h ${Math.round(sl % 60)}m` : 'Wala'}</b></span>
      </div>
      ${note ? `<p style="margin:10px 0 0;font-size:14px;line-height:1.55;color:var(--text-dim);white-space:pre-wrap">${esc(note.body)}</p>` : ''}`;
  }

  /* ---------- sheets ---------- */
  function openSheet(html, onMount) {
    $('sheetRoot').innerHTML = `<div class="sheet-bg" id="sheetBg"><div class="sheet">${html}</div></div>`;
    $('sheetBg').addEventListener('click', (e) => { if (e.target.id === 'sheetBg') closeSheet(); });
    if (onMount) onMount();
  }
  function closeSheet() { $('sheetRoot').innerHTML = ''; }

  function openLogWeight() {
    openSheet(`<h2>Log weight</h2>
      <p class="label">Picturan mo yung timbangan, o i type mo na lang.</p>
      <input type="file" id="wPhoto" accept="image/*" capture="environment" class="hidden">
      <div class="btns"><button class="btn btn-primary" id="wPhotoBtn"><i class="ti ti-camera"></i>Picture ng timbangan</button></div>
      <img id="wPrev" class="preview hidden" alt="">
      <p class="muted" id="wStatus"></p>
      <label class="field"><span>Timbang (kg)</span><input id="wKg" type="number" inputmode="decimal" step="0.1" min="30" max="250" placeholder="88.4"></label>
      <label class="field"><span>Petsa</span><input id="wDay" type="date" value="${today()}" max="${today()}"></label>
      <div class="err" id="wErr"></div>
      <div class="btns"><button class="btn btn-primary" id="wSave">Save</button><button class="btn" id="wCancel">Cancel</button></div>`, () => {
      let source = 'typed';
      $('wCancel').onclick = closeSheet;
      $('wPhotoBtn').onclick = () => $('wPhoto').click();
      $('wPhoto').onchange = async (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        $('wErr').textContent = '';
        $('wStatus').innerHTML = '<span class="spin"></span> Binabasa yung timbangan...';
        try {
          const { b64, url } = await shrink(f);
          $('wPrev').src = url; $('wPrev').classList.remove('hidden');
          const j = await fn('scale', { image_base64: b64, media_type: 'image/jpeg' });
          if (j.kg) { $('wKg').value = j.kg; source = 'photo'; $('wStatus').textContent = `Nabasa ko: ${fmt(j.kg, 1)} kg. I check mo kung tama bago i save.`; }
          else $('wStatus').textContent = 'Hindi ko mabasa yung numero. I type mo na lang.';
        } catch (err) { $('wStatus').textContent = ''; $('wErr').textContent = err.message; }
      };
      $('wSave').onclick = async () => {
        const kg = Number($('wKg').value), day = $('wDay').value || today();
        if (!(kg >= 30 && kg <= 250)) { $('wErr').textContent = 'Lagay mo yung timbang in kg.'; return; }
        $('wSave').disabled = true;
        const r = await api('polfit_weigh_ins', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ user_id: uid(), day, kg: Math.round(kg * 10) / 10, source }) });
        if (!r.ok) { $('wSave').disabled = false; $('wErr').textContent = 'Hindi na save. Try ulit.'; return; }
        const row = (await r.json())[0];
        S.weighs.push(row); S.weighs.sort((a, b) => a.day < b.day ? -1 : 1);
        closeSheet(); renderAll();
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
      img.onerror = () => reject(new Error('Hindi mabuksan yung picture.'));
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

  function openSettings() {
    const p = S.profile;
    openSheet(`<h2>Settings</h2>
      <p class="label">Goals</p>
      <label class="field"><span>Calories kada araw</span><input id="sKcal" type="number" inputmode="numeric" value="${p.kcal_goal}"></label>
      <label class="field"><span>Protein kada araw (g)</span><input id="sProt" type="number" inputmode="numeric" value="${p.protein_goal}"></label>
      <label class="field"><span>Goal timbang (kg)</span><input id="sGoal" type="number" inputmode="decimal" step="0.1" value="${p.goal_kg}"></label>
      <label class="field"><span>Goal date</span><input id="sDate" type="date" value="${p.goal_date}"></label>
      <label class="field"><span>Final goal (kg)</span><input id="sFinal" type="number" inputmode="decimal" step="0.1" value="${p.final_goal_kg}"></label>
      <label class="field"><span>Takbo kada linggo</span><input id="sRuns" type="number" inputmode="numeric" value="${p.runs_per_week}"></label>
      <div class="err" id="sErr"></div>
      <div class="btns"><button class="btn btn-primary" id="sSave">Save goals</button></div>
      <hr style="border:none;border-top:1px solid var(--border);margin:20px 0">
      <p class="label">Shortcut sync</p>
      <p class="muted">${p.sync_code_hash ? 'May naka setup nang sync code. Pag gumawa ka ng bago, titigil yung luma.' : 'Wala pang sync code.'}</p>
      <div id="codeBox"></div>
      <div class="btns"><button class="btn" id="sCode"><i class="ti ti-key"></i>${p.sync_code_hash ? 'Gumawa ng bagong code' : 'Gumawa ng sync code'}</button></div>
      <hr style="border:none;border-top:1px solid var(--border);margin:20px 0">
      <div class="btns"><button class="btn" id="sOut"><i class="ti ti-logout"></i>Sign out</button><button class="btn" id="sClose">Close</button></div>`, () => {
      $('sClose').onclick = closeSheet;
      $('sOut').onclick = () => { clearSession(); closeSheet(); showLogin(); };
      $('sSave').onclick = async () => {
        const body = {
          kcal_goal: Math.round(Number($('sKcal').value)), protein_goal: Math.round(Number($('sProt').value)),
          goal_kg: Number($('sGoal').value), goal_date: $('sDate').value, final_goal_kg: Number($('sFinal').value),
          runs_per_week: Math.round(Number($('sRuns').value)), updated_at: new Date().toISOString(),
        };
        if (Object.values(body).some((v) => v === '' || (typeof v === 'number' && !(v > 0)))) { $('sErr').textContent = 'May kulang o maling value.'; return; }
        const r = await api(`polfit_profile?user_id=eq.${uid()}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(body) });
        if (!r.ok) { $('sErr').textContent = 'Hindi na save.'; return; }
        S.profile = (await r.json())[0]; closeSheet(); renderAll();
      };
      $('sCode').onclick = async () => {
        const code = randomCode();
        const r = await api(`polfit_profile?user_id=eq.${uid()}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ sync_code_hash: await sha256Hex(code) }) });
        if (!r.ok) { $('codeBox').innerHTML = '<p class="err">Hindi nagawa. Try ulit.</p>'; return; }
        S.profile = (await r.json())[0];
        $('codeBox').innerHTML = `<p class="muted">Ito yung sync code mo. Isang beses lang ito lalabas, kaya i copy mo na at ilagay sa Shortcut. Wag mo i send kahit kanino.</p>
          <div class="code" id="codeTxt">${esc(code)}</div>
          <div class="btns"><button class="btn btn-primary" id="copyCode"><i class="ti ti-copy"></i>Copy code</button><button class="btn" id="copyUrl"><i class="ti ti-link"></i>Copy sync URL</button></div>`;
        $('copyCode').onclick = () => copy(code, 'copyCode');
        $('copyUrl').onclick = () => copy(`${FN_URL}?action=sync`, 'copyUrl');
        renderAlerts();
      };
    });
  }
  async function copy(text, btnId) {
    try { await navigator.clipboard.writeText(text); $(btnId).innerHTML = '<i class="ti ti-check"></i>Copied'; }
    catch { $(btnId).textContent = 'Hindi ma copy, i select mo na lang'; }
  }

  /* ---------- boot ---------- */
  function showLogin() { $('appView').classList.add('hidden'); $('loginView').classList.remove('hidden'); }
  async function showApp() {
    $('loginView').classList.add('hidden'); $('appView').classList.remove('hidden');
    $('todayLabel').textContent = niceDay(today());
    $('coachCard').innerHTML = '<p class="body"><span class="spin"></span> Loading...</p>';
    try { await loadAll(); renderAll(); loadCoach(); }
    catch (e) { $('coachCard').innerHTML = `<p class="body">${esc(e.message)}</p>`; }
  }

  document.addEventListener('click', (e) => { const a = e.target.closest('[data-act]'); if (a && a.dataset.act === 'settings') openSettings(); });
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
    if (document.visibilityState === 'visible' && token && await ensureSession()) { try { await loadAll(); renderAll(); loadCoach(); } catch { /* ignore */ } }
  });

  (async () => { if (await ensureSession()) showApp(); else showLogin(); })();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();

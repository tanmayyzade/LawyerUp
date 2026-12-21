// LawyerUp frontend — a small dependency-free single-page app talking to /api.
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app');

const state = { me: null, meta: null, compare: loadJSON('lu.compare', []), timers: [] };

// ------------------------------------------------------------------ utils
function loadJSON(k, d) { try { return JSON.parse(sessionStorage.getItem(k)) ?? d; } catch { return d; } }
function saveJSON(k, v) { sessionStorage.setItem(k, JSON.stringify(v)); }

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
/** Tagged template that escapes interpolations unless wrapped with raw(). */
const RAW = Symbol('raw');
const raw = (s) => ({ [RAW]: String(s) });
function h(strings, ...vals) {
  return strings.reduce((out, s, i) => {
    if (i === 0) return s;
    const v = vals[i - 1];
    const str = Array.isArray(v) ? v.map((x) => (x && x[RAW] !== undefined ? x[RAW] : esc(x))).join('')
      : v && v[RAW] !== undefined ? v[RAW] : esc(v);
    return out + str + s;
  }, '');
}

const rupees = (paise) => '₹' + (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const TZ = 'Asia/Kolkata';
const fmt = (d, opts) => new Intl.DateTimeFormat('en-IN', { timeZone: TZ, ...opts }).format(new Date(d));
const fmtDateTime = (d) => fmt(d, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const fmtTime = (d) => fmt(d, { hour: 'numeric', minute: '2-digit' });
const istDay = (d) => fmt(d, { year: 'numeric', month: '2-digit', day: '2-digit' }).split('/').reverse().join('-');
const initials = (name) => name.replace(/^Adv\.\s*/, '').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
const avatar = (person, size = '') => person?.avatarUrl || person?.photo_url
  ? h`<img class="avatar ${size}" src="${person.avatarUrl || person.photo_url}" alt="" referrerpolicy="no-referrer" />`
  : h`<span class="avatar ${size}">${initials(person?.name || '')}</span>`;
const stars = (r) => '★'.repeat(Math.round(r)) + '☆'.repeat(5 - Math.round(r));
const MODE = { video: 'Video call', phone: 'Phone call', in_person: 'In person' };
const STATUS = {
  pending_payment: ['Awaiting payment', 'warn'], confirmed: ['Confirmed', 'solid'], completed: ['Completed', ''],
  cancelled: ['Cancelled', 'dim'], expired: ['Expired', 'dim'],
};
const statusPill = (s) => h`<span class="pill ${STATUS[s]?.[1] || ''}">${STATUS[s]?.[0] || s}</span>`;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

class ApiError extends Error { constructor(msg, status, code, details) { super(msg); this.status = status; this.code = code; this.details = details; } }
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method, credentials: 'same-origin',
    headers: body !== undefined || method !== 'GET' ? { 'content-type': 'application/json' } : {},
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error?.message || `Request failed (${res.status})`, res.status, data?.error?.code, data?.error?.details);
  return data;
}

let toastTimer;
function toast(msg, isErr = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = `toast glass show${isErr ? ' err' : ''}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = 'toast glass'; }, 4000);
}
const fail = (e) => toast(e.message || String(e), true);

function go(hash) { if (location.hash === hash) render(); else location.hash = hash; }
function parseHash() {
  const [path, qs] = (location.hash.slice(1) || '/').split('?');
  return { path, params: new URLSearchParams(qs || '') };
}
function every(ms, fn) { const id = setInterval(fn, ms); state.timers.push(id); return id; }
const loading = () => { app.innerHTML = '<div class="spinner" aria-label="Loading"></div>'; };

const LOGIN_FOR = { client: '#/login', lawyer: '#/lawyer/login', admin: '#/admin/login' };
const loginFor = (role) => LOGIN_FOR[role] || '#/login';
/** Which sign-in page a protected path belongs to. */
const portalOfPath = (path) => (path.startsWith('/practice') || path.startsWith('/workspace') ? 'lawyer' : path.startsWith('/admin') ? 'admin' : 'client');
function requireLogin(role) {
  if (!state.me) { go(`${loginFor(role || 'client')}?next=${encodeURIComponent(location.hash)}`); return false; }
  if (role && state.me.role !== role) {
    const label = { client: 'client', lawyer: 'lawyer', admin: 'staff' }[role];
    app.innerHTML = h`<div class="empty">This page is for ${label} accounts, and you're signed in with a ${state.me.role === 'admin' ? 'staff' : state.me.role} account.<br/>
      <a class="btn ghost sm" style="margin-top:12px" href="${homeOf(state.me)}">Go to your home page</a></div>`;
    return false;
  }
  return true;
}

function showClientAdvocateModal() {
  const sheet = document.createElement('div');
  sheet.className = 'modal-backdrop';
  sheet.innerHTML = h`<div class="modal glass" role="dialog" aria-modal="true" aria-labelledby="account-surface-title">
    <button class="sheet-close" aria-label="Close">×</button>
    <p class="eyebrow">Account type</p><h2 id="account-surface-title">You’re signed in as a Client</h2>
    <p class="muted">Advocate profiles are managed in a separate workspace. Sign out to create or sign in to an Advocate account.</p>
    ${raw(workspacePreview())}
    <div class="row" style="margin-top:18px"><button class="btn" id="modal-signout">Sign out</button><button class="btn ghost" id="modal-close">Stay signed in</button></div>
  </div>`;
  document.body.append(sheet);
  const close = () => sheet.remove();
  sheet.addEventListener('click', (e) => { if (e.target === sheet || e.target.closest('.sheet-close') || e.target.id === 'modal-close') close(); });
  $('#modal-signout', sheet).onclick = async () => { await api('/auth/logout', { method: 'POST' }); state.me = null; close(); go('#/lawyer/login'); };
}

// ------------------------------------------------------------------ chrome: bar, footer, demo chip
const LOGO = '<svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M25 57C14 54 8 45 8 33 8 21 14 12 24 7M39 57c11-3 17-12 17-24 0-12-6-21-16-26" stroke-width="2.5"/><path d="M20 51 12 46M16 42 9 36M14 32 9 25M16 22l-2-7M44 51l8-5M48 42l7-6M50 32l5-7M48 22l2-7" stroke-width="1.7"/><path d="M12 46c3-1 6-1 8 1-1 3-4 4-8 2ZM9 36c3-1 6 0 7 3-3 2-5 1-7-1ZM9 25c3 0 5 2 5 5-3 1-5-1-5-5ZM14 15c3 1 4 3 3 6-3 0-4-2-3-6ZM52 46c-3-1-6-1-8 1 1 3 4 4 8 2ZM55 36c-3-1-6 0-7 3 3 2 5 1 7-1ZM55 25c-3 0-5 2-5 5-3 1-5-1-5-5ZM50 15c-3 1-4 3-3 6 3 0 4-2 3-6Z" fill="currentColor" stroke="none"/><path d="M32 10v6M17 18h30M32 18v27M24 48h16M22 51h20M17 18 13 30M47 18l4 12" stroke-width="2.5"/></g><circle cx="32" cy="9" r="3" fill="currentColor"/><path d="M10 30h16c-1 5-3.5 7-8 7s-7-2-8-7ZM38 30h16c-1 5-3.5 7-8 7s-7-2-8-7Z" fill="currentColor"/></svg>';
const ICON = {
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6L12 3Z"/><path d="m8.8 12.2 2.2 2.2 4.4-4.6"/></svg>',
  receipt: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 12h6M9 16h3"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  badge: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.2 9.6 2.5l2-.2.6 1.9 1.8 1-.6 1.9.6 1.9-1.8 1-.6 1.9-2-.2L8 14.8l-1.6-1.3-2 .2-.6-1.9-1.8-1 .6-1.9-.6-1.9 1.8-1 .6-1.9 2 .2L8 1.2Z" fill="#000"/><path d="m5.4 8.2 1.7 1.7 3.5-3.6" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
ICON.google = '<svg viewBox="0 0 24 24" aria-hidden="true" class="gicon"><circle cx="12" cy="12" r="9"/><path d="M15.8 12.2h-3.6M15.8 12.2a3.9 3.9 0 1 1-1.2-3"/></svg>';
const isDemo = () => Boolean(state.meta?.demoMode);
// On the public demo every listed lawyer is fictional, so public cards say so instead of claiming verification.
const verifiedBadge = (lawyer, own = false) => raw(!own && isDemo()
  ? '<span class="verified sample">Sample profile · fictional</span>'
  : `<span class="verified">${ICON.badge}Enrolled with ${esc(lawyer?.bar_council || 'State Bar Council')} · Verified</span>`);

const LAWYER_SIDE = new Set(['/for-lawyers', '/lawyer/login', '/lawyer/signup']);
function renderNav() {
  const me = state.me;
  const { path } = parseHash();
  const link = (href, label) => {
    const p = href.slice(1);
    const on = p === '/' ? path === '/' : (path === p || path.startsWith(`${p}/`) || (p === '/find' && path.startsWith('/lawyers')));
    return h`<a href="${href}" class="${on ? 'active' : ''}">${label}</a>`;
  };
  const links = me?.role === 'lawyer'
    ? [link('#/practice', 'Your practice'), link('#/find', 'Lawyer directory')]
    : [link('#/find', 'Find a lawyer'), link('#/how-it-works', 'How it works'), link('#/for-lawyers', 'For lawyers')];
  if (me?.role === 'client') links.push(link('#/bookings', 'My consultations'));
  if (me?.role === 'admin') links.push(link('#/admin', 'Admin'));
  $('#nav').innerHTML = links.join('');
  $('#account').innerHTML = me
    ? h`<div class="profile-menu">
        <button class="who profile-toggle" id="profile-toggle" type="button" aria-haspopup="menu" aria-expanded="false" title="Open profile menu">
          ${raw(me.avatarUrl ? h`<img class="avatar" src="${me.avatarUrl}" alt="" referrerpolicy="no-referrer" />` : h`<span class="avatar">${initials(me.name)}</span>`)}
          <span>${me.name.replace(/^Adv\.\s*/, '').split(' ')[0]}</span><span class="profile-chevron" aria-hidden="true">⌄</span>
        </button>
        <div class="profile-popover hidden" id="profile-menu" role="menu">
          <div class="profile-menu-head"><b>${me.name}</b><span>${me.email}</span></div>
          <a href="#/profile" role="menuitem">Profile &amp; settings</a>
          ${raw(me.role === 'lawyer' ? '<a href="#/practice" role="menuitem">Your practice</a>' : me.role === 'admin' ? '<a href="#/admin" role="menuitem">Admin workspace</a>' : '<a href="#/bookings" role="menuitem">My consultations</a>')}
          <a href="#/help" role="menuitem">Help centre</a>
          <a href="#/privacy" role="menuitem">Privacy</a>
          <div class="profile-menu-sep"></div>
          <button class="profile-menu-action" id="logout" type="button" role="menuitem">Sign out</button>
        </div>
      </div>`
    : (LAWYER_SIDE.has(path)
      ? h`<a class="btn ghost sm hide-sm" href="#/lawyer/login">Lawyer sign in</a><a class="btn sm" href="#/lawyer/signup">Join as a lawyer</a>`
      : h`<a class="btn ghost sm hide-sm" href="#/login">Sign in</a><a class="btn sm" href="#/register">Get started</a>`);
  $('#logout')?.addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST' }); state.me = null; toast('Signed out.'); go('#/');
  });
  if (!me) $('#nav').insertAdjacentHTML('beforeend', LAWYER_SIDE.has(path) ? '<a href="#/lawyer/login" class="mobile-only">Lawyer sign in</a>' : '<a href="#/login" class="mobile-only">Sign in</a>');
}
$('.menu-toggle').addEventListener('click', () => {
  const open = $('#nav').classList.toggle('open');
  $('.menu-toggle').setAttribute('aria-expanded', String(open));
});
document.addEventListener('click', (e) => {
  const toggle = e.target.closest('#profile-toggle');
  const menu = $('#profile-menu');
  if (toggle && menu) {
    const open = menu.classList.toggle('hidden') === false;
    toggle.setAttribute('aria-expanded', String(open));
  } else if (menu && !e.target.closest('.profile-menu')) {
    menu.classList.add('hidden'); $('#profile-toggle')?.setAttribute('aria-expanded', 'false');
  }
});
addEventListener('scroll', () => $('#bar').classList.toggle('scrolled', scrollY > 8), { passive: true });

function renderFooter() {
  $('#footer').innerHTML = h`
    <div class="footer-inner">
      <div class="brand-col">
        <a href="#/" class="brand">${raw(LOGO)}<span class="wordmark">LawyerUp</span></a>
        <p>Verified advocates, fees you can see before you book, and consultations by video, phone or in person. Starting in Mumbai.</p>
      </div>
      <div><h4>Clients</h4><ul>
        <li><a href="#/find">Find a lawyer</a></li><li><a href="#/how-it-works">How it works</a></li>
        <li><a href="#/pricing">Pricing</a></li><li><a href="#/refunds">Cancellation and refunds</a></li><li><a href="#/help">Help</a></li></ul></div>
      <div><h4>Lawyers</h4><ul>
        <li><a href="#/for-lawyers">Join LawyerUp</a></li><li><a href="#/lawyer/signup">Create a profile</a></li>
        <li><a href="#/lawyer/login">Lawyer sign in</a></li></ul></div>
      <div><h4>Company</h4><ul>
        <li><a href="#/about">About</a></li><li><a href="#/contact">Contact us</a></li><li><a href="#/privacy">Privacy</a></li><li><a href="#/terms">Terms</a></li></ul></div>
    </div>
    <div class="fine"><span>© ${new Date().getFullYear()} LawyerUp</span>
      <span>LawyerUp connects you with independent advocates. Nothing on this site is legal advice.</span></div>`;
}

function renderDemoChip() {
  const chip = $('#demo-chip');
  chip.innerHTML = '<span><b>This is a demo.</b> The lawyers listed are fictional sample profiles. Bookings, payments and ID checks are simulated, so no money moves. Don\'t enter real passwords, ID numbers or case details.</span>';
  chip.classList.remove('hidden');
}

// ------------------------------------------------------------------ search
let map, markers = {}, googleMapsPromise;
function loadGoogleMaps() {
  if (window.google?.maps) return Promise.resolve();
  if (!state.meta?.googleMapsApiKey) return Promise.reject(new Error('Google Maps is not configured yet.'));
  if (googleMapsPromise) return googleMapsPromise;
  googleMapsPromise = new Promise((resolve, reject) => {
    const callback = `lawyerUpMapsReady_${Date.now()}`;
    window[callback] = () => { delete window[callback]; resolve(); };
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(state.meta.googleMapsApiKey)}&loading=async&callback=${callback}`;
    script.async = true; script.defer = true;
    script.onerror = () => { delete window[callback]; googleMapsPromise = null; reject(new Error('Google Maps could not load.')); };
    document.head.appendChild(script);
  });
  return googleMapsPromise;
}
const ISSUE_HINTS = [
  [/\b(landlords?|tenants?|deposits?|flats?|rent(al|ing)?|evict(ion)?)\b/i, 'property'],
  [/\b(divorce|maintenance|custody|marriage)\b/i, 'family'],
  [/\b(job|salary|fired|termination|employment|wages|laid off)\b/i, 'employment'],
  [/\b(fir|arrest|bail|police|criminal)\b/i, 'criminal'],
  [/\b(consumer|refund|product|service)\b/i, 'consumer'],
  [/\b(company|startup|shareholder|business)\b/i, 'corporate'],
  [/\b(intellectual property|copyright|trademark|patent)\b/i, 'ip'],
  [/\b(wills?|inheritance|succession)\b/i, 'wills'],
  [/\b(property|land|real estate)\b/i, 'property'],
];
function suggestIssue(text, specializations) {
  const hit = ISSUE_HINTS.find(([pattern]) => pattern.test(text));
  return hit && specializations.find(s => s.slug === hit[1]);
}
function waitlistMarkup(city, s) {
  return h`<div class="waitlist card" style="margin-top:18px"><h3>Get notified when a match is available</h3><p class="small muted">Leave your email and we’ll let you know when a verified advocate joins this area.</p>
    <form id="waitlist-form" class="row"><input name="email" type="email" placeholder="you@example.com" required value="${state.me?.email || ''}" /><input name="phone" inputmode="numeric" placeholder="Mobile (optional)" /><button class="btn sm">Notify me</button></form><span class="hint">We won’t create an account or send marketing messages.</span></div>`;
}
function bindWaitlist(city, s) {
  $('#waitlist-form')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target; const btn = f.querySelector('button'); btn.disabled = true;
    try { const r = await api('/waitlist', { method: 'POST', body: { email: f.email.value, phone: f.phone.value || undefined, city, area: s.area || undefined, specialization: s.specialization || undefined } }); f.innerHTML = `<b>${esc(r.message)}</b>`; }
    catch (err) { fail(err); btn.disabled = false; }
  });
}
async function viewSearch({ params }) {
  const meta = state.meta;
  const s = {
    area: params.get('area') || '', lat: params.get('lat') || '', lng: params.get('lng') || '',
    radiusKm: params.get('radiusKm') || '10', specialization: params.get('specialization') || '',
    language: params.get('language') || '', mode: params.get('mode') || '', maxFee: params.get('maxFee') || '',
    minRating: params.get('minRating') || '', sort: params.get('sort') || 'distance', q: params.get('q') || '',
  };
  const searchHash = location.hash;
  const { places } = await api(`/places?city=${meta.defaultCity}`);
  if (location.hash !== searchHash) return;
  const city = meta.cities.find((c) => c.slug === meta.defaultCity);
  const opt = (v, label, cur) => h`<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${label}</option>`;

  app.innerHTML = h`
    <section class="page-head">
      <h1>Find a lawyer near you</h1>
      <p class="muted">${raw(isDemo() ? h`${state.meta.counts.lawyers} fictional sample profiles in ${city.name} (demo). Fees are shown before you book.` : !meta.counts.lawyers ? 'Explore sample profiles while we verify the first advocates in Mumbai.' : h`${state.meta.counts.lawyers} verified advocates in ${city.name}. Fees are shown before you book.`)}</p>
      <form id="search" class="searchbar glass" autocomplete="off">
        <div><label for="area">Area</label>
          <input id="area" name="area" list="places" placeholder="e.g. Bandra West, Andheri, Fort" value="${s.lat ? '' : s.area}" />
          <datalist id="places">${places.map((p) => raw(h`<option value="${p.name}">`))}</datalist></div>
        <div><label for="specialization">Legal issue</label>
          <select id="specialization" name="specialization">${raw(opt('', 'Any area of law', s.specialization))}${meta.specializations.map((x) => raw(opt(x.slug, x.name, s.specialization)))}</select></div>
        <div><label for="mode">Mode</label>
          <select id="mode" name="mode">${raw(opt('', 'Any mode', s.mode))}${Object.entries(MODE).map(([k, v]) => raw(opt(k, v, s.mode)))}</select></div>
        <div><label for="sort">Sort</label>
          <select id="sort" name="sort">${[['distance', 'Nearest'], ['fee', 'Lowest fee'], ['rating', 'Highest review score'], ['experience', 'Most experienced']].map(([k, v]) => raw(opt(k, v, s.sort)))}</select></div>
        <div class="actions">
          <button class="btn" type="submit">Search</button>
          <button class="btn ghost" type="button" id="locate" title="Use my current location">Near me</button>
        </div>
        <input type="hidden" name="lat" value="${s.lat}" /><input type="hidden" name="lng" value="${s.lng}" />
      </form>
      <button class="link filter-toggle" type="button" id="more-filters">More filters <span id="filter-count"></span></button>
      <div class="filters hidden" id="advanced-filters">
        <label class="field-inline"><span>Within</span><select name="radiusKm" form="search">${[2, 5, 10, 20, 50].map((r) => raw(opt(r, `${r} km`, s.radiusKm)))}</select></label>
        <label class="field-inline"><span>Language</span><select name="language" form="search">${raw(opt('', 'Any language', s.language))}${meta.languages.map((l) => raw(opt(l, l, s.language)))}</select></label>
        <label class="field-inline"><span>Maximum fee</span><select name="maxFee" form="search">${raw(opt('', 'Any fee', s.maxFee))}${[500, 1000, 2000, 3000, 5000].map((f) => raw(opt(f, `Up to ₹${f.toLocaleString('en-IN')}`, s.maxFee)))}</select></label>
        <label class="field-inline"><span>Minimum rating</span><select name="minRating" form="search">${raw(opt('', 'Any rating', s.minRating))}${[4, 4.5].map((r) => raw(opt(r, `${r}★ & up`, s.minRating)))}</select></label>
        <label class="field-inline"><span>Keyword</span><input name="q" form="search" placeholder="Name or keyword" value="${s.q}" /></label>
        <div class="triage"><label for="issue-helper">Not sure which area?</label><div class="row"><input id="issue-helper" placeholder="Describe your issue in plain English" /><button class="btn ghost sm" type="button" id="triage-issue">Suggest area</button></div><span class="hint">For example: “my landlord won't return my deposit”.</span></div>
      </div>
    </section>
    <div class="results-head"><div id="summary" class="muted">Searching…</div><div class="small muted">Fees shown per session. LawyerUp adds a ${meta.platformFeePercent}% service fee at checkout.</div></div>
    <div class="results"><div id="list"><div role="status" aria-label="Searching" class="search-skeleton"></div></div><div id="map" aria-label="Map of lawyers"></div></div>`;

  const form = $('#search');
  const submit = () => {
    const fd = new FormData(form); const p = new URLSearchParams();
    for (const [k, v] of fd) if (v) p.set(k, v);
    if (p.get('area')) { p.delete('lat'); p.delete('lng'); }
    if (p.get('radiusKm') === '10') p.delete('radiusKm');
    if (p.get('sort') === 'distance') p.delete('sort');
    go(`#/find?${p}`);
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  $$('.filters select').forEach((el) => el.addEventListener('change', submit));
  $('#more-filters').addEventListener('click', () => { const panel = $('#advanced-filters'); panel.classList.toggle('hidden'); $('#more-filters').classList.toggle('on', !panel.classList.contains('hidden')); });
  const activeAdvanced = ['radiusKm', 'language', 'maxFee', 'minRating', 'q'].filter((k) => s[k] && !(k === 'radiusKm' && s[k] === '10')).length;
  $('#filter-count').textContent = activeAdvanced ? `(${activeAdvanced})` : '';
  $('#triage-issue').addEventListener('click', () => {
    const pick = suggestIssue($('#issue-helper').value, meta.specializations);
    if (!pick) return toast('Try a little more detail, or choose an area from the list.', true);
    form.specialization.value = pick.slug; toast(`Suggested area: ${pick.name}`); submit();
  });
  $('#area').addEventListener('change', () => { form.lat.value = ''; form.lng.value = ''; });
  $('#locate').addEventListener('click', () => {
    if (!navigator.geolocation) return toast('Location is not available in this browser.', true);
    $('#locate').disabled = true;
    navigator.geolocation.getCurrentPosition(
      (pos) => { form.lat.value = pos.coords.latitude.toFixed(5); form.lng.value = pos.coords.longitude.toFixed(5); form.area.value = ''; submit(); },
      () => { $('#locate').disabled = false; toast('Could not get your location. Type an area instead.', true); },
      { timeout: 8000 });
  });

  const qs = new URLSearchParams(Object.entries(s).filter(([, v]) => v));
  let data;
  try { data = await api(`/lawyers?city=${meta.defaultCity}&${qs}`); }
  catch (e) { if (location.hash !== searchHash) return; $('#list').innerHTML = h`<div class="empty">${e.message}</div>`; $('#summary').textContent = ''; return; }

  if (location.hash !== searchHash) return;
  $('#summary').innerHTML = h`<b>${data.count}</b> lawyer${data.count === 1 ? '' : 's'} within ${data.radiusKm} km of ${data.centre.label}`;
  if (!meta.counts.lawyers && !data.count) {
    $('#summary').innerHTML = h`No verified matches within ${data.radiusKm} km of ${data.centre.label}. <button class="link" id="jump-waitlist">Get notified</button>`;
    $('#jump-waitlist').onclick = () => $('#waitlist-form input').focus();
  }
  $('#list').innerHTML = data.count ? data.lawyers.map(lawyerCard).join('')
    : state.meta.counts.lawyers === 0
      ? h`<div class="empty">${raw(waitlistMarkup(city.name, s))}</div>`
      : h`<div class="empty">No verified lawyers match in this radius.<br/><button class="btn ghost sm" id="widen" style="margin-top:12px">Search within 50 km</button></div>`;
  if (!data.count && !meta.counts.lawyers && city.slug === 'mumbai') {
    $('#list').insertAdjacentHTML('afterbegin',sampleList(data,s));
  }
  $('#widen')?.addEventListener('click', () => { form.radiusKm.value = '50'; submit(); });
  if (!data.count && state.meta.counts.lawyers === 0) bindWaitlist(city.slug, s);
  $$('#list [data-compare]').forEach((cb) => cb.addEventListener('change', () => toggleCompare(data.lawyers.find((l) => l.id === cb.dataset.compare), cb)));
  // Bound availability requests to the first visible results.
  for (const el of $$('#list [data-next-slot]').slice(0, 4)) {
    api(`/lawyers/${el.dataset.nextSlot}/slots?date=${istDay(Date.now())}`).then(({slots}) => {
      const next = slots.find(slot => slot.available && Date.parse(slot.startsAt) > Date.now());
      if (next) el.textContent = 'Next slot today · ' + fmtTime(next.startsAt) + ' IST';
    }).catch(() => {}); // The profile calendar remains available.
  }
  await renderMap(data);
  renderCompareTray();
}

// Fictional previews stay out of the directory, verification and payment APIs.
const samples = [
  ['Ananya Desai','Bandra West',19.06,72.83,'property rera',1500,'Marathi',8,'Sale agreements, rental deposits and delayed possession'],
  ['Kabir Shah','Andheri West',19.136,72.827,'corporate ip',2500,'Gujarati',11,'Founder agreements, trademarks and licensing'],
  ['Neha Rao','Powai',19.117,72.906,'employment cyber',1200,'Kannada',6,'Unpaid wages, termination and online fraud'],
  ['Arjun Kulkarni','Fort',18.935,72.835,'civil criminal',2000,'Marathi',12,'Civil claims, court procedure and bail applications'],
  ['Isha Mehta','Bandra West',19.055,72.835,'family divorce',1800,'Gujarati',9,'Parenting arrangements, maintenance and separation'],
  ['Sameer Khan','Andheri East',19.115,72.868,'consumer motor-accident',1000,'Urdu',5,'Refund disputes and accident compensation'],
  ['Mira Iyer','Powai',19.12,72.908,'tax wills',3500,'Tamil',14,'Estate planning, succession and tax notices'],
  ['Rohan Patil','Fort',18.932,72.836,'banking cheque-bounce',1500,'Marathi',7,'Loan disputes and dishonoured cheques'],
].map(([name,area,lat,lng,issues,fee,language,years,bio],id) =>
  ({id,name,area,lat,lng,issues:issues.split(' '),fee,years,bio,languages:['English','Hindi',language]}));

function sampleSlots(id) {
  const now = Date.now();
  const midnight = Date.parse(istDay(now) + 'T00:00:00+05:30');
  return [0,1,2].flatMap(day => [10,14,17].map(hour =>
    midnight + (day*24 + hour + (id%3)/2)*3600000)).filter(time => time > now);
}

function sampleList(data, s) {
  const {lat,lng} = data.centre;
  const matches = samples.map(p => ({...p, km:111.2*Math.hypot(p.lat-lat,(p.lng-lng)*0.945)}))
    .filter(p => p.km <= data.radiusKm && (!s.specialization || p.issues.includes(s.specialization))
      && (!s.language || p.languages.includes(s.language)) && (!s.maxFee || p.fee <= Number(s.maxFee))
      && !Number(s.minRating) && [p.name,p.area,p.bio].join(' ').toLowerCase().includes(s.q.trim().toLowerCase()))
    .sort((a,b) => s.sort === 'fee' ? a.fee-b.fee : s.sort === 'experience' ? b.years-a.years : a.km-b.km);
  if (!matches.length) return '<p><a href="#/sample/0">Try a sample booking in Bandra West</a></p>';
  return h`<section class="samples"><h2>Try a sample booking</h2>
    <p class="muted small">Fictional Mumbai profiles. No appointments or payments will be made.</p>
    ${matches.map(p => raw(h`<article class="lawyer-card">
      ${raw(avatar(p))}<div><span class="pill dim">Sample profile</span>
      <h3><a href="#/sample/${p.id}">${p.name}</a></h3>
      <p class="small">${p.area} · ${p.years} years · ${p.languages.join(', ')}</p>
      <p>${p.bio}</p><b class="small">Next sample slot · ${fmtDateTime(sampleSlots(p.id)[0])} IST</b></div>
      <div class="price"><b>${rupees(p.fee*100)}</b><span class="small">30 minutes</span>
      <a class="btn sm" href="#/sample/${p.id}">Preview booking</a></div></article>`))}
  </section>`;
}

function viewSample({path}) {
  const p = samples[Number(path.split('/').pop())];
  if (!p) return go('#/find');
  const slots = sampleSlots(p.id);
  const fee = p.fee * 100;
  const service = Math.round(fee * state.meta.platformFeePercent / 100);
  app.innerHTML = h`<section class="preview card">
    <a href="#/find">← Find a lawyer</a>
    <p class="eyebrow">Sample profile · Fictional advocate</p>
    <h1>${p.name}</h1><p>${p.area}, Mumbai · ${p.years} years · ${p.languages.join(', ')}</p>
    <p>${p.bio}</p><span class="pill dim">Bar Council check · Illustration only</span>
    <details><summary>Sample review</summary><p>“I left with a clear list of documents to gather and a plan for the next conversation.”</p></details>
    <h2>Choose a time</h2><p>30 minutes · India time · No real reservation or charge</p>
    <div class="slot-choices">${slots.map(time => raw(h`<button class="btn ghost sm" aria-pressed="false" data-slot="${time}">${fmtDateTime(time)}</button>`))}</div>
    <div id="preview-total" aria-live="polite"></div></section>`;
  const total = $('#preview-total');
  $$('[data-slot]').forEach(button => button.onclick = () => {
    $$('[data-slot]').forEach(b => b.setAttribute('aria-pressed',String(b === button)));
    total.innerHTML = receipt({name:p.name, session_minutes:30, price:{fee_paise:fee, platform_fee_paise:service,total_paise:fee+service}})
      + '<button class="btn" id="try-booking">Confirm sample booking</button>';
    $('#try-booking').onclick = () => {
      total.innerHTML = h`<div class="notice success"><b>Preview complete · ${button.textContent}</b><br>No appointment was booked and no payment was taken.</div>`;
    };
  });
}

function lawyerCard(l) {
  const inCompare = state.compare.some((c) => c.id === l.id);
  return h`<article class="lawyer-card" data-id="${l.id}">
    ${raw(avatar({ name: l.name, photo_url: l.photo_url }))}
    <div>
      <h3><a href="#/lawyers/${l.id}">${l.name}</a></h3>
      <div class="meta"><span>${l.area} · ${l.distance_km} km</span><span>${l.experience_years} yrs experience</span>
        ${raw(l.rating_count ? h`<span><span class="stars">${stars(l.rating_avg)}</span> ${l.rating_avg.toFixed(1)} (${l.rating_count})</span>` : '<span>New</span>')}</div>
      <p class="small" style="margin-bottom:8px">${l.headline || ''}</p>
      <div class="chips">${l.specializations.map((s) => raw(h`<span class="chip">${s.name}</span>`))}</div>
      <div class="meta" style="margin:8px 0 0">${l.languages.join(', ')} · ${l.modes.map((m) => MODE[m]).join(' / ')}</div>
      <div class="small muted" style="margin-top:5px">Enrolled with ${l.bar_council} · Verified</div>
      <b class="small" data-next-slot="${l.id}"></b>
    </div>
    <div class="price">
      <div><b>${rupees(l.fee_paise)}</b><div class="small muted">per ${l.session_minutes} min</div></div>
      <a class="btn sm" href="#/lawyers/${l.id}">View & book</a>
      <label class="check small"><input type="checkbox" data-compare="${l.id}" ${inCompare ? 'checked' : ''}/> Compare</label>
    </div>
  </article>`;
}

async function renderMap(data) {
  if (map) { map = null; }
  const el = $('#map');
  try { await loadGoogleMaps(); }
  catch { el.innerHTML = '<div class="empty small">Map unavailable right now — results are listed.</div>'; return; }
  map = new google.maps.Map(el, {
    center: { lat: data.centre.lat, lng: data.centre.lng },
    zoom: 12,
    mapTypeControl: false,
    streetViewControl: false,
    fullscreenControl: true,
    gestureHandling: 'cooperative',
  });
  new google.maps.Marker({ position: { lat: data.centre.lat, lng: data.centre.lng }, map, title: 'Search centre' });
  new google.maps.Circle({ map, center: { lat: data.centre.lat, lng: data.centre.lng }, radius: data.radiusKm * 1000, strokeColor: '#0a0a0a', strokeOpacity: 0.8, strokeWeight: 1, fillColor: '#0a0a0a', fillOpacity: 0.03 });
  // The map sits in a grid whose width settles after the async Maps script
  // returns. Triggering resize here prevents the first default search from
  // rendering as a grey or partially blank tile.
  requestAnimationFrame(() => { google.maps.event.trigger(map, 'resize'); map.setCenter({ lat: data.centre.lat, lng: data.centre.lng }); });
  markers = {};
  const bounds = new google.maps.LatLngBounds({ lat: data.centre.lat, lng: data.centre.lng });
  const info = new google.maps.InfoWindow();
  for (const l of data.lawyers) {
    const position = { lat: l.lat, lng: l.lng };
    const m = new google.maps.Marker({ position, map, title: `${l.name} · ${rupees(l.fee_paise)}` });
    m.addListener('click', () => { info.setContent(h`<b>${l.name}</b><br>${l.area} · ${rupees(l.fee_paise)} / ${l.session_minutes} min<br><a href="#/lawyers/${l.id}">View and book</a>`); info.open({ anchor: m, map }); });
    markers[l.id] = m; bounds.extend(position);
  }
  if (data.lawyers.length) map.fitBounds(bounds, { top: 30, right: 30, bottom: 30, left: 30 });
  google.maps.event.addListenerOnce(map, 'bounds_changed', () => { if (map.getZoom() > 14) map.setZoom(14); });
  $$('.lawyer-card').forEach((c) => {
    c.addEventListener('mouseenter', () => highlight(c.dataset.id, true));
    c.addEventListener('mouseleave', () => highlight(c.dataset.id, false));
  });
}
function highlight(id, on) {
  $(`.lawyer-card[data-id="${id}"]`)?.classList.toggle('hl', on);
  markers[id]?.setZIndex(on ? 1000 : undefined);
}

// ------------------------------------------------------------------ compare
function toggleCompare(l, cb) {
  if (cb.checked) {
    if (state.compare.length >= 3) { cb.checked = false; return toast('You can compare up to 3 lawyers.', true); }
    state.compare.push({ id: l.id, name: l.name });
  } else state.compare = state.compare.filter((c) => c.id !== l.id);
  saveJSON('lu.compare', state.compare); renderCompareTray();
}
function renderCompareTray() {
  $('.compare-tray')?.remove();
  if (!state.compare.length || !parseHash().path.match(/^\/find$/)) return;
  const tray = document.createElement('div');
  tray.className = 'compare-tray';
  tray.innerHTML = h`<span>${state.compare.length} selected</span>
    <button class="btn sm" ${state.compare.length < 2 ? 'disabled' : ''} id="do-compare">Compare</button>
    <button class="link small" id="clear-compare">Clear</button>`;
  document.body.append(tray);
  $('#do-compare').onclick = () => go(`#/compare?ids=${state.compare.map((c) => c.id).join(',')}`);
  $('#clear-compare').onclick = () => { state.compare = []; saveJSON('lu.compare', []); $$('[data-compare]').forEach((c) => { c.checked = false; }); renderCompareTray(); };
}

async function viewCompare({ params }) {
  const ids = (params.get('ids') || '').split(',').filter(Boolean).slice(0, 3);
  if (ids.length < 2) { app.innerHTML = '<div class="empty">Pick at least two lawyers to compare.</div>'; return; }
  loading();
  const ls = (await Promise.all(ids.map((id) => api(`/lawyers/${id}`).catch(() => null)))).filter(Boolean).map((r) => r.lawyer);
  const nextSlots = Object.fromEntries(await Promise.all(ls.map(async (l) => {
    for (let i = 0; i < 14; i++) {
      const { slots = [] } = await api(`/lawyers/${l.id}/slots?date=${istDay(Date.now() + i * 86_400_000)}`).catch(() => ({ slots: [] }));
      const open = slots.find((s) => s.available); if (open) return [l.id, open.startsAt];
    }
    return [l.id, null];
  })));
  const min = (f) => Math.min(...ls.map(f)); const max = (f) => Math.max(...ls.map(f));
  const perMin = (l) => l.fee_paise / l.session_minutes;
  const row = (label, cell, best) => h`<tr><th>${label}</th>${ls.map((l) => raw(h`<td class="${best && best(l) ? 'best' : ''}">${raw(cell(l))}</td>`))}</tr>`;
  app.innerHTML = h`
    <button class="link small muted" data-back>← Back to results</button>
    <h1 style="margin-top:8px">Compare advocates</h1>
    <p class="muted">Bold marks the best value in each row. Facts are shown as provided and verified by LawyerUp where noted.</p>
    <div class="table-wrap"><table class="compare">
      <tr><th></th>${ls.map((l) => raw(h`<td><div class="avatar" style="margin-bottom:8px">${initials(l.name)}</div><b>${l.name}</b><div class="small muted">${l.area}</div></td>`))}</tr>
      ${raw(row('Consultation fee', (l) => h`${rupees(l.fee_paise)}`, (l) => l.fee_paise === min((x) => x.fee_paise)))}
      ${raw(row('Session length', (l) => h`${l.session_minutes} min`, (l) => l.session_minutes === max((x) => x.session_minutes)))}
      ${raw(row('Effective rate', (l) => h`${rupees(Math.round(perMin(l)))} / min`, (l) => perMin(l) === min(perMin)))}
      ${raw(row('You pay (incl. service fee)', (l) => h`${rupees(l.price.total_paise)}`, (l) => l.price.total_paise === min((x) => x.price.total_paise)))}
      ${raw(row('Experience', (l) => h`${l.experience_years} years`, (l) => l.experience_years === max((x) => x.experience_years)))}
      ${raw(row('Rating', (l) => (l.rating_count ? h`${l.rating_avg.toFixed(1)} ★ (${l.rating_count})` : 'New'), (l) => l.rating_count && l.rating_avg === max((x) => x.rating_avg)))}
      ${raw(row('Modes', (l) => esc(l.modes.map((m) => MODE[m]).join(', '))))}
      ${raw(row('Languages', (l) => esc(l.languages.join(', '))))}
      ${raw(row('Courts practised', (l) => esc((l.courts || []).join(', ') || 'Not provided')))}
      ${raw(row('Practice areas', (l) => esc(l.specializations.map((s) => s.name).join(', '))))}
      ${raw(row('Next available', (l) => nextSlots[l.id] ? fmtDateTime(nextSlots[l.id]) : 'Check profile'))}
      ${raw(row('Enrolment', (l) => h`${l.bar_council}<br><span class="small muted">since ${l.enrollment_year}</span>`))}
      ${raw(row('', (l) => h`<a class="btn sm" href="#/lawyers/${l.id}">Book</a>`))}
    </table></div>`;
}

// ------------------------------------------------------------------ profile + booking
async function viewLawyer({ path }) {
  const id = path.split('/')[2];
  loading();
  let data;
  try { data = await api(`/lawyers/${id}`); } catch (e) { app.innerHTML = h`<div class="empty">${e.message}</div>`; return; }
  const l = data.lawyer;
  const pending = loadJSON('lu.pending', null);
  const sel = { day: null, slot: null, mode: l.modes[0], topic: '' };
  if (pending?.lawyerId === l.id) Object.assign(sel, pending.sel);

  const byDay = {};
  for (const a of data.availability) (byDay[a.weekday] ||= []).push(`${a.start}–${a.end}`);
  app.innerHTML = h`
    <button class="link small muted" data-back>← Back</button>
    <div class="grid-2" style="margin-top:12px">
      <div>
        <div class="profile-head">
          ${raw(avatar({ name: l.name, photo_url: l.photo_url }, 'lg'))}
          <div><h1 style="margin:0">${l.name}</h1>
            <div class="muted">${l.headline || ''}</div>
            <div class="meta" style="margin-top:6px"><span>${l.area}, ${l.city}</span><span>${l.experience_years} yrs experience</span>
              ${raw(l.rating_count ? h`<span>${stars(l.rating_avg)} ${l.rating_avg.toFixed(1)} · ${l.rating_count} reviews</span>` : '')}</div></div>
        </div>
        <div class="card">
          ${verifiedBadge(l)}
          <span class="small muted" style="margin-left:10px">${l.bar_council}, enrolment ${l.enrollment_number}</span>
          <div class="divider"></div>
          <p>${l.bio || ''}</p>
          <div class="chips" style="margin:10px 0">${l.specializations.map((s) => raw(h`<span class="chip">${s.name}</span>`))}</div>
          <div class="row small" style="margin-top:12px">
            <div><b>Languages</b><br>${l.languages.join(', ')}</div>
            <div><b>Courts</b><br>${(l.courts || []).join(', ') || 'Not provided'}</div>
            <div><b>Consultation</b><br>${l.modes.map((m) => MODE[m]).join(', ')}</div>
            <div><b>Office</b><br>${l.office_address || l.area}</div>
          </div>
        </div>
        <div class="card"><h3>Weekly hours (IST)</h3>
          <table class="breakdown">${[1, 2, 3, 4, 5, 6, 0].map((d) => raw(h`<tr><td>${WEEKDAYS[d]}</td><td class="muted">${(byDay[d] || ['Closed']).join(', ')}</td></tr>`))}</table>
        </div>
        <div class="card"><h3>Reviews</h3>
          ${raw(data.reviews.length ? data.reviews.map((r) => h`<div class="review"><span class="stars">${stars(r.rating)}</span> <b>${r.client_first_name}</b> <span class="small muted">· ${fmt(r.created_at, { month: 'short', year: 'numeric' })}</span><div>${r.comment || ''}</div></div>`).join('') : '<p class="muted">No reviews yet.</p>')}
        </div>
      </div>
      <aside class="card glass sticky" id="book">
        <h2 style="margin-bottom:2px">${rupees(l.fee_paise)} <span class="small muted" style="font-weight:400">/ ${l.session_minutes} min session</span></h2>
        <p class="small muted">Book a consultation</p>
        <label>Mode</label>
        <div class="seg" id="modes">${l.modes.map((m) => raw(h`<button type="button" data-mode="${m}">${MODE[m]}</button>`))}</div>
        <label style="margin-top:14px">Date</label>
        <div class="days" id="days"></div>
        <div id="slots"><div class="spinner"></div></div>
        <div class="field" style="margin-top:14px"><label for="topic">Pre-consultation brief <span class="muted">(optional)</span></label>
          <textarea id="topic" maxlength="500" placeholder="What would you like the advocate to know? e.g. 'Builder has delayed possession by 2 years'">${sel.topic}</textarea>
          <div class="hint">Keep it general. Do not enter Aadhaar numbers or other identity numbers.</div></div>
        <div class="field"><label for="booking-files">Attach helpful papers <span class="muted">(optional)</span></label><input id="booking-files" type="file" accept="application/pdf,image/jpeg,image/png" multiple /><div class="hint">Up to 3 PDF/JPEG/PNG files, 4 MB each. Share only what your advocate needs.</div></div>
        <table class="breakdown">
          <tr><td>Consultation fee</td><td>${rupees(l.price.fee_paise)}</td></tr>
          <tr><td>LawyerUp service fee (${state.meta.platformFeePercent}%)</td><td>${rupees(l.price.platform_fee_paise)}</td></tr>
          <tr class="total"><td>Total</td><td>${rupees(l.price.total_paise)}</td></tr>
        </table>
        <button class="btn block" id="continue" style="margin-top:14px" disabled>Choose a time</button>
        <p class="small muted" style="margin-top:10px">Free cancellation up to ${state.meta.freeCancelHours} hours before. Your slot is held for ${state.meta.bookingHoldMinutes} minutes while you pay.</p>
      </aside>
    </div>`;

  const setMode = (m) => { sel.mode = m; $$('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m)); };
  $$('#modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
  setMode(l.modes.includes(sel.mode) ? sel.mode : l.modes[0]);

  const days = [...Array(14)].map((_, i) => istDay(Date.now() + i * 86_400_000));
  $('#days').innerHTML = days.map((d) => {
    const dt = new Date(`${d}T12:00:00+05:30`);
    return h`<button type="button" class="day" data-day="${d}"><small>${fmt(dt, { weekday: 'short' })}</small><b>${fmt(dt, { day: 'numeric' })}</b><small>${fmt(dt, { month: 'short' })}</small></button>`;
  }).join('');

  const updateCta = () => {
    const btn = $('#continue');
    btn.disabled = !sel.slot;
    btn.textContent = sel.slot ? `Continue · ${fmtDateTime(sel.slot.startsAt)}` : 'Choose a time';
  };
  async function loadDay(day) {
    sel.day = day;
    $$('#days .day').forEach((b) => b.classList.toggle('on', b.dataset.day === day));
    $('#slots').innerHTML = '<div class="spinner"></div>';
    const { slots } = await api(`/lawyers/${l.id}/slots?date=${day}`);
    if (!slots.length) { $('#slots').innerHTML = '<p class="small muted" style="margin-top:12px">Not available on this day.</p>'; }
    else {
      const any = slots.some((x) => x.available);
      $('#slots').innerHTML = h`<div class="slots">${slots.map((x) => raw(h`<button type="button" class="slot ${sel.slot?.startsAt === x.startsAt ? 'on' : ''}" data-start="${x.startsAt}" ${x.available ? '' : 'disabled'}>${fmtTime(x.startsAt)}</button>`))}</div>
        ${raw(any ? '' : '<p class="small muted" style="margin-top:8px">Fully booked — try another day.</p>')}`;
      $$('#slots .slot').forEach((b) => b.addEventListener('click', () => {
        sel.slot = slots.find((x) => x.startsAt === b.dataset.start);
        $$('#slots .slot').forEach((x) => x.classList.toggle('on', x === b)); updateCta();
      }));
    }
    updateCta();
  }
  $$('#days .day').forEach((b) => b.addEventListener('click', () => { sel.slot = null; loadDay(b.dataset.day); }));

  // Open the first day that has a free slot (or the remembered one)
  let start = sel.day && days.includes(sel.day) ? sel.day : null;
  if (!start) {
    for (const d of days) {
      const { slots } = await api(`/lawyers/${l.id}/slots?date=${d}`);
      if (slots.some((x) => x.available)) { start = d; break; }
    }
  }
  await loadDay(start || days[0]);

  $('#continue').addEventListener('click', async () => {
    sel.topic = $('#topic').value.trim();
    if (!state.me) {
      saveJSON('lu.pending', { lawyerId: l.id, sel });
      toast('Sign in or create an account to book.');
      return go(`#/login?next=${encodeURIComponent(`#/lawyers/${l.id}`)}`);
    }
    if (state.me.role !== 'client') return toast('Sign in with a client account to book.', true);
    const btn = $('#continue'); btn.disabled = true; btn.textContent = 'Holding your slot…';
    try {
      const res = await api('/bookings', { method: 'POST', body: { lawyerId: l.id, startsAt: sel.slot.startsAt, mode: sel.mode, issueSummary: sel.topic || undefined } });
      const files = [...($('#booking-files')?.files || [])].slice(0, 3);
      for (const file of files) {
        if (file.size > 4 * 1024 * 1024 || !['application/pdf', 'image/jpeg', 'image/png'].includes(file.type)) throw new Error('Attachments must be PDF, JPEG or PNG files smaller than 4 MB.');
        const dataUrl = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file); });
        await api(`/bookings/${res.booking.id}/documents`, { method: 'POST', body: { filename: file.name, mimeType: file.type, data: String(dataUrl).split(',')[1] } });
      }
      sessionStorage.removeItem('lu.pending');
      go(`#/checkout/${res.booking.id}`);
    } catch (e) {
      if (e.code === 'phone_required') { saveJSON('lu.pending', { lawyerId: l.id, sel }); toast(e.message); return go(`#/complete-profile?next=${encodeURIComponent(`#/lawyers/${l.id}`)}`); }
      if (e.code === 'kyc_required') { saveJSON('lu.pending', { lawyerId: l.id, sel }); return showKycPrompt(() => $('#continue').click()); }
      fail(e); if (e.code === 'slot_taken') { sel.slot = null; loadDay(sel.day); } else updateCta();
    }
  });
}

function showKycPrompt(onDone) {
  const box = document.createElement('div');
  box.className = 'notice strong';
  box.style.marginTop = '12px';
  box.innerHTML = h`<b>Verify your identity to book</b>
    <p class="small" style="margin:6px 0 10px">In production this uses an Aadhaar e-KYC partner or DigiLocker, and LawyerUp keeps only a verification reference.
    In this build it's a sandbox check — nothing is collected.</p>
    <button class="btn sm" id="kyc-go">Verify (sandbox)</button>`;
  $('#continue').after(box);
  $('#kyc-go').onclick = async () => {
    try { await api('/auth/kyc/start', { method: 'POST' }); state.me.kycStatus = 'verified'; box.remove(); toast('Identity verified.'); onDone(); }
    catch (e) { fail(e); }
  };
}

// ------------------------------------------------------------------ checkout
async function viewCheckout({ path }) {
  if (!requireLogin('client')) return;
  const id = path.split('/')[2];
  loading();
  let { booking: b } = await api(`/bookings/${id}`);
  if (b.status !== 'pending_payment') return go(`#/bookings/${b.id}`);

  const render = () => {
    const p = b.payment;
    app.innerHTML = h`
      <div style="max-width:640px;margin:0 auto">
        <h1>Confirm & pay</h1>
        <div class="notice strong" id="hold">Slot held for <b id="countdown">—</b>. Complete payment to confirm.</div>
        <div class="card" style="margin-top:14px">
          <div class="profile-head" style="margin-bottom:10px"><div class="avatar">${initials(b.lawyer_name)}</div>
            <div><h3 style="margin:0">${b.lawyer_name}</h3><div class="muted small">${MODE[b.mode]} · ${fmtDateTime(b.starts_at)} – ${fmtTime(b.ends_at)} IST</div></div></div>
          ${raw(b.issue_summary ? h`<p class="small"><b>Topic:</b> ${b.issue_summary}</p>` : '')}
          <table class="breakdown">
            <tr><td>Consultation fee</td><td>${rupees(b.fee_paise)}</td></tr>
            <tr><td>LawyerUp service fee</td><td>${rupees(b.platform_fee_paise)}</td></tr>
            <tr class="total"><td>Total payable</td><td>${rupees(b.total_paise)}</td></tr>
          </table>
        </div>
        ${raw(p?.status === 'failed' ? h`<div class="notice" style="margin-top:14px">Last attempt failed: ${p.failure_reason || 'payment failed'}. You can try again.</div>` : '')}
        <div class="card" style="margin-top:14px">
          ${raw(state.meta.payments.provider === 'razorpay'
            ? h`<button class="btn block" id="pay">Pay ${rupees(b.total_paise)} with Razorpay</button>`
            : h`<p class="small muted" style="margin-top:0">Test payment gateway — no money moves. Choose an outcome:</p>
               <div class="row"><button class="btn" id="pay">Pay ${rupees(b.total_paise)} (test success)</button>
               <button class="btn ghost" id="pay-fail">Simulate a failed payment</button></div>`)}
          <div class="row" style="margin-top:12px"><button class="link small muted" id="cancel">Cancel and release this slot</button></div>
        </div>
      </div>`;

    const left = () => Math.max(0, new Date(b.hold_expires_at) - Date.now());
    const tick = () => {
      const ms = left();
      const el = $('#countdown'); if (!el) return;
      el.textContent = `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
      if (!ms) { $('#hold').innerHTML = 'Your hold has expired. If you still pay, we confirm the slot if it is free — otherwise you get an automatic full refund.'; }
    };
    tick(); every(1000, tick);

    const orderFor = async () => {
      if (b.payment?.status === 'created') return { orderId: b.payment.provider_order_id, amount: b.total_paise };
      const { checkout } = await api(`/bookings/${b.id}/payment-order`, { method: 'POST' });
      return checkout;
    };
    const finish = async (r) => {
      const res = await api('/payments/verify', { method: 'POST', body: r });
      toast(res.message, res.outcome !== 'confirmed' && res.outcome !== 'already');
      go(`#/bookings/${b.id}`);
    };
    const reportFail = async (orderId, reason) => {
      const res = await api('/payments/failed', { method: 'POST', body: { orderId, reason } });
      b = res.booking; toast(res.message, true); render();
    };

    $('#pay').onclick = async () => {
      $('#pay').disabled = true;
      try {
        const order = await orderFor();
        if (state.meta.payments.provider === 'razorpay') {
          await loadScript('https://checkout.razorpay.com/v1/checkout.js');
          const rzp = new window.Razorpay({
            key: state.meta.payments.razorpayKeyId, order_id: order.orderId, amount: order.amount, currency: 'INR',
            name: 'LawyerUp', description: `Consultation with ${b.lawyer_name}`,
            prefill: { name: state.me.name, email: state.me.email, contact: state.me.phone }, theme: { color: '#0a0a0a' },
            handler: (r) => finish({ orderId: r.razorpay_order_id, paymentId: r.razorpay_payment_id, signature: r.razorpay_signature }).catch(fail),
            modal: { ondismiss: () => { $('#pay').disabled = false; } },
          });
          rzp.on('payment.failed', (r) => reportFail(order.orderId, r.error?.description).catch(fail));
          rzp.open();
        } else {
          const r = await api('/payments/mock/checkout', { method: 'POST', body: { orderId: order.orderId, outcome: 'success' } });
          await finish(r);
        }
      } catch (e) { fail(e); $('#pay').disabled = false; if (e.code === 'not_payable') go(`#/bookings/${b.id}`); }
    };
    $('#pay-fail')?.addEventListener('click', async () => {
      try {
        const order = await orderFor();
        const r = await api('/payments/mock/checkout', { method: 'POST', body: { orderId: order.orderId, outcome: 'failure' } });
        await reportFail(order.orderId, r.reason);
      } catch (e) { fail(e); }
    });
    $('#cancel').onclick = async () => {
      try { await api(`/bookings/${b.id}/cancel`, { method: 'POST', body: { reason: 'Abandoned at checkout' } }); toast('Slot released.'); go(`#/lawyers/${b.lawyer_id}`); }
      catch (e) { fail(e); }
    };
  };
  render();
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if ($(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load the payment window.'));
    document.head.append(s);
  });
}

// ------------------------------------------------------------------ bookings
async function viewBookings({ params }) {
  if (!requireLogin()) return;
  if (state.me.role === 'lawyer') return go('#/practice/appointments');
  const scope = params.get('scope') || 'upcoming';
  loading();
  const { bookings } = await api(`/bookings?scope=${scope}`);
  const isLawyer = state.me.role === 'lawyer';
  app.innerHTML = h`
    <h1>${isLawyer ? 'Consultations' : 'My consultations'}</h1>
    ${raw(state.me.role === 'client' && state.me.kycStatus !== 'verified' ? '<div class="notice" style="margin-bottom:14px">Verify your identity before your first booking — you\'ll be prompted when you book.</div>' : '')}
    <div class="tabs"><button data-s="upcoming" class="${scope === 'upcoming' ? 'on' : ''}">Upcoming</button><button data-s="past" class="${scope === 'past' ? 'on' : ''}">Past & cancelled</button></div>
    ${raw(bookings.length ? bookings.map((b) => bookingRow(b, isLawyer)).join('')
      : h`<div class="empty">No ${scope} consultations.${raw(isLawyer ? '' : '<br><a class="btn sm" href="#/find" style="margin-top:12px">Find a lawyer</a>')}</div>`)}`;
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => go(`#/bookings?scope=${b.dataset.s}`)));
}
function bookingRow(b, isLawyer) {
  return h`<a class="booking-row" href="#/bookings/${b.id}">
    <div class="datebox"><small>${fmt(b.starts_at, { month: 'short' })}</small><b>${fmt(b.starts_at, { day: 'numeric' })}</b><small>${fmt(b.starts_at, { weekday: 'short' })}</small></div>
    <div><b>${isLawyer ? b.client_name : b.lawyer_name}</b>
      <div class="small muted">${fmtTime(b.starts_at)} – ${fmtTime(b.ends_at)} · ${MODE[b.mode]} · ${rupees(isLawyer ? b.fee_paise : b.total_paise)}</div>
      ${raw(b.issue_summary ? h`<div class="small" style="margin-top:2px">${b.issue_summary}</div>` : '')}</div>
    <div>${raw(statusPill(b.status))}</div></a>`;
}

async function viewBooking({ path }) {
  if (!requireLogin()) return;
  const id = path.split('/')[2];
  loading();
  let b;
  try { ({ booking: b } = await api(`/bookings/${id}`)); } catch (e) { app.innerHTML = h`<div class="empty">${e.message}</div>`; return; }
  if (b.lawyer_id === state.me.id) return viewLawyerBooking(b);
  const me = state.me; const isLawyer = b.lawyer_id === me.id; const isClient = b.client_id === me.id;
  const started = new Date(b.starts_at) <= new Date();
  const canCancel = ['pending_payment', 'confirmed'].includes(b.status) && !started && me.role !== 'admin';
  const lateCancel = isClient && (new Date(b.starts_at) - Date.now()) / 3_600_000 < state.meta.freeCancelHours;
  const chatOpen = ['confirmed', 'completed'].includes(b.status) && me.role !== 'admin';

  const how = {
    video: b.meeting_url ? h`<a class="btn" href="${b.meeting_url}" target="_blank" rel="noopener">Join video call</a><div class="small muted" style="margin-top:6px">The link works from 10 minutes before the start.</div>` : '',
    phone: h`<p class="small">${isLawyer ? 'Call the client on their registered number at the scheduled time.' : 'Your lawyer will call your registered mobile number at the scheduled time.'}</p>`,
    in_person: h`<p class="small"><b>Office:</b> ${b.office_address || b.lawyer_area}</p>`,
  }[b.mode];

  app.innerHTML = h`
    <a href="#/bookings" class="small muted">← All consultations</a>
    <div class="grid-2" style="margin-top:12px">
      <div>
        <div class="card">
          <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
            <div><h1 style="margin-bottom:4px">${isLawyer ? b.client_name : b.lawyer_name}</h1>
              <div class="muted">${fmtDateTime(b.starts_at)} – ${fmtTime(b.ends_at)} IST · ${MODE[b.mode]}${b.reschedule_count ? ' · Rescheduled' : ''}</div></div>
            ${raw(statusPill(b.status))}
          </div>
          ${raw(b.issue_summary ? h`<p style="margin-top:12px"><b>Pre-consultation brief:</b> ${b.issue_summary}</p>` : '')}
          ${raw(b.lawyer_summary ? h`<div class="notice success" style="margin-top:12px"><b>Follow-up summary</b><p class="small" style="margin:6px 0 0">${b.lawyer_summary}</p><span class="micro muted">Updated ${b.summary_updated_at ? fmtDateTime(b.summary_updated_at) : ''}</span></div>` : '')}
          ${raw(b.documents?.length ? h`<div class="small" style="margin-top:12px"><b>Shared papers</b><div class="doc-list">${b.documents.map((d) => raw(h`<a href="/api/bookings/${b.id}/documents/${d.id}" target="_blank" rel="noopener">${d.filename}</a>`))}</div></div>` : '')}
          ${raw(b.status === 'confirmed' ? h`<div class="divider"></div>${raw(how)}` : '')}
          ${raw(b.status === 'pending_payment' && isClient ? h`<div class="divider"></div><a class="btn" href="#/checkout/${b.id}">Complete payment</a>` : '')}
          ${raw(b.status === 'cancelled' ? h`<p class="small muted" style="margin-top:12px">Cancelled ${fmtDateTime(b.cancelled_at)}${b.cancel_reason ? ` — ${b.cancel_reason}` : ''}</p>` : '')}
        </div>
        ${raw(chatOpen ? `<div class="card"><h3>Messages</h3><p class="small muted">Use this for scheduling and quick questions. Share sensitive documents only through channels your lawyer confirms.</p>
          <div class="chat"><div class="chat-log" id="log"></div>
          <form class="chat-form" id="chat"><textarea name="body" placeholder="Write a message…" maxlength="2000" required></textarea><button class="btn">Send</button></form></div></div>` : '')}
        ${raw(isClient && b.status === 'completed' && !b.reviewed ? `<div class="card"><h3>Rate your consultation</h3>
          <form id="review"><div class="field"><select name="rating" required><option value="">Rating…</option>${[5, 4, 3, 2, 1].map((r) => `<option value="${r}">${'★'.repeat(r)} ${r}</option>`).join('')}</select></div>
          <div class="field"><textarea name="comment" maxlength="1000" placeholder="What was helpful? (optional)"></textarea></div><button class="btn">Submit review</button></form></div>` : '')}
      </div>
      <aside class="card glass sticky">
        <h3>Payment</h3>
        <table class="breakdown">
          ${raw(isLawyer ? h`<tr class="total"><td>Your fee</td><td>${rupees(b.fee_paise)}</td></tr>` : h`
          <tr><td>Consultation fee</td><td>${rupees(b.fee_paise)}</td></tr>
          <tr><td>Service fee</td><td>${rupees(b.platform_fee_paise)}</td></tr>
          <tr class="total"><td>Total</td><td>${rupees(b.total_paise)}</td></tr>`)}
        </table>
        ${raw(b.payment ? h`<p class="small muted" style="margin-top:8px">Status: <b>${b.payment.status}</b>${b.payment.refunded_paise ? ` · refunded ${rupees(b.payment.refunded_paise)}` : ''}</p>` : '')}
        ${raw(b.status === 'confirmed' && !started ? (() => { const rs = canReschedule(b, me); return h`<div class="divider"></div>
          <div class="stack" style="--gap:8px">
            ${raw(rs.ok ? '<button class="btn ghost block" id="reschedule">Reschedule</button>' : '')}
            <a class="btn ghost block" href="${googleCalendarLink(b)}" target="_blank" rel="noopener">Add to Google Calendar</a>
            <a class="btn ghost block" href="${calendarLink(b)}" download>Download .ics</a>
          </div>
          <p class="micro muted" style="margin:8px 0 0">${rs.ok ? (rs.left !== undefined ? `You can move this booking ${rs.left} more ${rs.left === 1 ? 'time' : 'times'}, up to ${state.meta.freeCancelHours} hours before it starts.` : '') : rs.why || ''} The invite includes reminders a day and 15 minutes before.</p>`; })() : '')}
        ${raw(canCancel ? h`<div class="divider"></div>
          <p class="small muted">${isLawyer ? 'Cancelling refunds the client in full.' : lateCancel ? `Less than ${state.meta.freeCancelHours} hours to go: cancelling now refunds 50%.` : 'Free cancellation — you\'ll get a full refund.'}</p>
          <button class="btn danger block" id="cancel">Cancel consultation</button>` : '')}
        ${raw(isLawyer && b.status === 'confirmed' && started ? '<div class="divider"></div><button class="btn block" id="complete">Mark as completed</button>' : '')}
        ${raw(isClient && b.status === 'completed' ? h`<div class="divider"></div><a class="btn ghost block" href="#/lawyers/${b.lawyer_id}">Book a follow-up</a>` : '')}
      </aside>
    </div>`;

  $('#reschedule')?.addEventListener('click', () => openReschedule(b, render));
  $('#cancel')?.addEventListener('click', async () => {
    const reason = prompt('Reason for cancelling (optional):');
    if (reason === null) return;
    try {
      const r = await api(`/bookings/${b.id}/cancel`, { method: 'POST', body: { reason: reason || undefined } });
      toast(r.refund ? `Cancelled. Refund of ${rupees(r.refund.amount_paise)} initiated.` : 'Cancelled.'); render();
    } catch (e) { fail(e); }
  });
  $('#complete')?.addEventListener('click', async () => {
    try { await api(`/bookings/${b.id}/complete`, { method: 'POST' }); toast('Marked as completed.'); render(); } catch (e) { fail(e); }
  });
  $('#review')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api(`/bookings/${b.id}/review`, { method: 'POST', body: { rating: Number(f.rating.value), comment: f.comment.value.trim() || undefined } }); toast('Thanks for your review!'); render(); }
    catch (err) { fail(err); }
  });

  if (chatOpen) {
    let last = 0;
    const log = $('#log');
    const pull = async () => {
      try {
        const { messages } = await api(`/bookings/${b.id}/messages?after=${last}`);
        if (!messages.length) { if (!last && !log.children.length) log.innerHTML = '<div class="muted small" id="nomsg" style="margin:auto">No messages yet.</div>'; return; }
        $('#nomsg')?.remove();
        for (const m of messages) {
          log.insertAdjacentHTML('beforeend', h`<div class="msg ${m.sender_id === me.id ? 'me' : ''}">${m.body}<small>${m.sender_id === me.id ? 'You' : m.sender_name} · ${fmtTime(m.created_at)}</small></div>`);
          last = m.id;
        }
        log.scrollTop = log.scrollHeight;
      } catch { /* transient */ }
    };
    await pull(); every(4000, pull);
    $('#chat').addEventListener('submit', async (e) => {
      e.preventDefault(); const f = e.target; const body = f.body.value.trim(); if (!body) return;
      f.body.disabled = true;
      try { await api(`/bookings/${b.id}/messages`, { method: 'POST', body: { body } }); f.body.value = ''; await pull(); }
      catch (err) { fail(err); } finally { f.body.disabled = false; f.body.focus(); }
    });
    $('#chat textarea').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chat').requestSubmit(); } });
  }
}

// ------------------------------------------------------------------ reschedule & calendar
const calendarLink = (b) => `/api/bookings/${b.id}/calendar.ics`;
const googleCalendarLink = (b) => {
  const start = new Date(b.starts_at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const end = new Date(b.ends_at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const details = encodeURIComponent(`LawyerUp consultation with ${b.lawyer_name || 'your advocate'}\n${MODE[b.mode] || b.mode}\n${location.origin}/#/bookings/${b.id}`);
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(`LawyerUp consultation with ${b.lawyer_name || 'your advocate'}`)}&dates=${start}/${end}&details=${details}`;
};

function canReschedule(b, me) {
  if (b.status !== 'confirmed' || new Date(b.starts_at) <= new Date()) return { ok: false };
  if (b.lawyer_id === me.id) return { ok: true };
  const hours = (new Date(b.starts_at) - Date.now()) / 3_600_000;
  if (hours < state.meta.freeCancelHours) return { ok: false, why: `Rescheduling closes ${state.meta.freeCancelHours} hours before the start.` };
  if ((b.reschedule_count || 0) >= 2) return { ok: false, why: 'This booking has already been moved twice. Message your lawyer to arrange another change.' };
  return { ok: true, left: 2 - (b.reschedule_count || 0) };
}

/** Glass sheet with a day strip and open slots; resolves after a successful move. */
function openReschedule(b, onDone) {
  const sheet = document.createElement('div');
  sheet.className = 'sheet-backdrop';
  sheet.innerHTML = h`<div class="sheet glass" role="dialog" aria-modal="true" aria-labelledby="rs-title">
    <div class="sheet-head"><div><h2 id="rs-title">Pick a new time</h2>
      <p class="small muted" style="margin:0">Currently ${fmtDateTime(b.starts_at)}. The fee you paid carries over.</p></div>
      <button class="sheet-close" aria-label="Close">×</button></div>
    <div class="days" id="rs-days"></div>
    <div id="rs-slots"><div class="spinner"></div></div>
    <div class="sheet-foot"><span class="small muted" id="rs-pick">No time selected</span><button class="btn" id="rs-go" disabled>Move consultation</button></div>
  </div>`;
  document.body.append(sheet);
  const close = () => { sheet.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  sheet.addEventListener('click', (e) => { if (e.target === sheet || e.target.closest('.sheet-close')) close(); });

  let pick = null;
  const days = [...Array(14)].map((_, i) => istDay(Date.now() + i * 86_400_000));
  $('#rs-days', sheet).innerHTML = days.map((d) => {
    const dt = new Date(`${d}T12:00:00+05:30`);
    return h`<button type="button" class="day" data-day="${d}"><small>${fmt(dt, { weekday: 'short' })}</small><b>${fmt(dt, { day: 'numeric' })}</b><small>${fmt(dt, { month: 'short' })}</small></button>`;
  }).join('');
  const load = async (day) => {
    $$('#rs-days .day', sheet).forEach((x) => x.classList.toggle('on', x.dataset.day === day));
    $('#rs-slots', sheet).innerHTML = '<div class="spinner"></div>';
    const { slots } = await api(`/lawyers/${b.lawyer_id}/slots?date=${day}`);
    const open = slots.filter((s) => s.startsAt !== new Date(b.starts_at).toISOString());
    $('#rs-slots', sheet).innerHTML = open.length
      ? h`<div class="slots">${open.map((s) => raw(h`<button type="button" class="slot" data-start="${s.startsAt}" ${s.available ? '' : 'disabled'}>${fmtTime(s.startsAt)}</button>`))}</div>`
      : '<p class="small muted" style="margin-top:12px">No hours on this day.</p>';
    $$('#rs-slots .slot', sheet).forEach((btn) => btn.addEventListener('click', () => {
      pick = btn.dataset.start;
      $$('#rs-slots .slot', sheet).forEach((x) => x.classList.toggle('on', x === btn));
      $('#rs-pick', sheet).textContent = `New time: ${fmtDateTime(pick)}`;
      $('#rs-go', sheet).disabled = false;
    }));
  };
  $$('#rs-days .day', sheet).forEach((x) => x.addEventListener('click', () => { pick = null; $('#rs-go', sheet).disabled = true; load(x.dataset.day); }));
  load(istDay(b.starts_at) >= days[0] ? istDay(b.starts_at) : days[0]);

  $('#rs-go', sheet).addEventListener('click', async () => {
    const go = $('#rs-go', sheet); go.disabled = true; go.textContent = 'Moving…';
    try {
      await api(`/bookings/${b.id}/reschedule`, { method: 'POST', body: { startsAt: pick } });
      close(); toast(`Moved to ${fmtDateTime(pick)}. Download the calendar invite again to update your calendar.`);
      onDone?.();
    } catch (e) {
      fail(e); go.textContent = 'Move consultation';
      if (e.code === 'slot_taken') { pick = null; load(istDay(Date.now())); } else go.disabled = false;
    }
  });
}

// ------------------------------------------------------------------ Google sign-in & profile completion
const GOOGLE_ERRORS = {
  google_cancelled: 'Google sign-in was cancelled.',
  google_expired: 'That sign-in took too long. Please try again.',
  google_state: 'We couldn\'t verify that sign-in. Please try again.',
  google_failed: 'Google sign-in didn\'t work. Please try again.',
  google_unverified: 'Your Google email isn\'t verified, so we can\'t use it to sign in.',
  google_off: 'Google sign-in isn\'t set up on this site yet.',
  account_disabled: 'This account has been disabled.',
};
function googleButton(next, label = 'Continue with Google', note = '') {
  if (!state.meta.googleSignIn) return '';
  const href = `/api/auth/google/start${next ? `?next=${encodeURIComponent(next)}` : ''}`;
  return h`<a class="btn ghost block google-btn" href="${href}">${raw(ICON.google)}<span>${label}</span></a>
    ${raw(note ? h`<p class="micro muted" style="margin:8px 0 0;text-align:center">${note}</p>` : '')}
    <div class="or"><span>or</span></div>`;
}

async function viewCompleteProfile({ params }) {
  if (!requireLogin()) return;
  const next = params.get('next') || '#/find';
  if (!state.me.needsPhone) return go(next);
  app.innerHTML = h`
    <div class="auth"><div class="card glass">
      <h1>One more step</h1>
      <p class="muted">Hi ${firstName(state.me.name)}. Add your mobile number so your lawyer can reach you about consultations. It's only shared with lawyers you book.</p>
      <form id="phone-form" style="margin-top:18px">
        <div class="field"><label for="ph">Mobile number</label><input id="ph" name="phone" inputmode="numeric" autocomplete="tel-national" placeholder="10-digit mobile" required /></div>
        <button class="btn block" id="ph-btn">Save and continue</button>
      </form>
      <p class="small" style="margin-top:14px"><a href="${next}">Skip for now</a> <span class="muted">You'll need it before booking.</span></p>
    </div></div>`;
  const f = $('#phone-form');
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); const btn = $('#ph-btn'); btn.disabled = true;
    try {
      const { user } = await api('/auth/phone', { method: 'POST', body: { phone: f.phone.value } });
      state.me = { ...state.me, ...user }; toast('Mobile number saved.'); go(next);
    } catch (err) { fail(err); } finally { btn.disabled = false; }
  });
}

async function viewProfile() {
  if (!requireLogin()) return;
  const me = state.me;
  const kycStatus = me.kycStatus || 'not_started';
  const kycLabel = { not_started: 'Not started', pending: 'In review', verified: 'Verified', rejected: 'Needs attention' }[kycStatus] || kycStatus;
  const kycClass = kycStatus === 'verified' ? 'solid' : kycStatus === 'rejected' ? 'warn' : 'dim';
  const emailUnavailable = state.meta.emailProvider === 'console' && state.meta.demoMode === false;
  app.innerHTML = h`
    <div class="wrap profile-settings-page">
      <section class="page-hero compact"><p class="eyebrow">Account</p><h1>Profile &amp; settings</h1><p class="lede">Keep your contact details and identity status up to date.</p></section>
      <div class="profile-settings-grid">
        <section class="card settings-card">
          <div class="settings-card-head"><div><h2>Personal details</h2><p class="muted">These details are used for consultations and account notices.</p></div>${raw(avatar(me, 'lg'))}</div>
          <form id="account-form">
            <div class="field"><label for="profile-name">Full name</label><input id="profile-name" name="name" value="${me.name}" minlength="2" maxlength="120" required autocomplete="name" /></div>
            <div class="field"><label for="profile-phone">Mobile number</label><input id="profile-phone" name="phone" value="${me.phone || ''}" inputmode="numeric" autocomplete="tel-national" placeholder="10-digit mobile" /><div class="hint">Used only for consultation contact.</div></div>
            <button class="btn" id="account-save">Save changes</button>
          </form>
        </section>

        ${raw(state.meta.kycProvider === 'sandbox' ? '' : h`<section class="card settings-card">
          <div class="settings-card-head"><div><h2>Identity verification</h2><p class="muted">Required before booking a consultation.</p></div><span class="pill ${kycClass}">${kycLabel}</span></div>
          ${raw(kycStatus === 'verified'
            ? '<p>Your identity status is up to date.</p>'
            : '<p>LawyerUp never asks for or stores your Aadhaar number or document.</p>')}
          ${raw(kycStatus === 'verified' ? '' : '<button class="btn" id="kyc-start" type="button" style="margin-top:14px">Start identity check</button>')}
        </section>`)}

        <section class="card settings-card">
          <h2>Email address</h2>
          <p class="muted">Your email is used to sign in and receive important account messages.</p>
          <form id="email-form">
            <div class="field"><label>Current email</label><input value="${me.email}" readonly autocomplete="email" /></div>
            <div class="field"><label for="new-email">New email</label><input id="new-email" name="email" type="email" autocomplete="email" placeholder="name@example.com" ${emailUnavailable ? 'disabled' : ''} /></div>
            ${raw(emailUnavailable ? '<p class="hint">Email delivery is not connected on this deployment yet, so email changes are paused until an email provider is configured.</p>' : '<p class="hint">We will send a verification code to the new address before changing it.</p>')}
            <button class="btn ghost" id="email-request" ${emailUnavailable ? 'disabled' : ''}>Send verification code</button>
            <div id="email-confirm" class="hidden" style="margin-top:14px"><div class="field"><label for="email-code">Verification code</label><input id="email-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code" /></div><button class="btn" id="email-confirm-btn">Confirm new email</button></div>
          </form>
        </section>

        <section class="card settings-card">
          <h2>Sign-in &amp; privacy</h2>
          <div class="settings-list"><div><b>Google sign-in</b><span>${me.signIn.google ? 'Connected' : 'Not connected'}</span></div><div><b>Password sign-in</b><span>${me.signIn.password ? 'Set' : 'Google account'}</span></div><div><b>Account type</b><span>${me.role === 'admin' ? 'Staff admin' : me.role === 'lawyer' ? 'Advocate' : 'Client'}</span></div></div>
          <p class="small muted" style="margin-top:16px">You can review how LawyerUp handles information in <a href="#/privacy">Privacy</a> and <a href="#/terms">Terms</a>.</p>
        </section>
      </div>
    </div>`;

  $('#account-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const btn = $('#account-save'); btn.disabled = true; btn.textContent = 'Saving…';
    try { const { user } = await api('/auth/profile', { method: 'PUT', body: { name: e.target.name.value, phone: e.target.phone.value } }); state.me = { ...state.me, ...user }; toast('Profile updated.'); renderNav(); }
    catch (err) { fail(err); } finally { btn.disabled = false; btn.textContent = 'Save changes'; }
  });
  $('#kyc-start')?.addEventListener('click', async () => {
    const btn = $('#kyc-start'); btn.disabled = true; btn.textContent = 'Checking…';
    try { const result = await api('/auth/kyc/start', { method: 'POST' }); state.me = { ...state.me, kycStatus: result.kycStatus, kycProvider: state.meta.kycProvider, kycVerifiedAt: result.kycStatus === 'verified' ? new Date().toISOString() : null }; toast(result.note || 'Identity check updated.'); render(); }
    catch (err) { fail(err); btn.disabled = false; btn.textContent = 'Start identity check'; }
  });
  $('#email-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const requestBtn = $('#email-request'); const confirm = $('#email-confirm');
    if (!confirm.classList.contains('hidden')) {
      const btn = $('#email-confirm-btn'); btn.disabled = true;
      try { const { user } = await api('/auth/profile/email/confirm', { method: 'POST', body: { email: e.target.email.value, code: e.target.code.value } }); state.me = { ...state.me, ...user }; toast('Email address updated.'); renderNav(); e.target.reset(); confirm.classList.add('hidden'); }
      catch (err) { fail(err); } finally { btn.disabled = false; }
      return;
    }
    requestBtn.disabled = true; requestBtn.textContent = 'Sending…';
    try { await api('/auth/profile/email/request', { method: 'POST', body: { email: e.target.email.value } }); e.target.email.readOnly = true; confirm.classList.remove('hidden'); requestBtn.classList.add('hidden'); toast('Verification code sent to your new email.'); }
    catch (err) { fail(err); requestBtn.disabled = false; requestBtn.textContent = 'Send verification code'; }
  });
}

// ------------------------------------------------------------------ auth
async function afterAuth(user, params) {
  state.me = user;
  const next = params.get('next');
  toast(`Welcome, ${user.name.replace(/^Adv\.\s*/, '').split(' ')[0]}.`);
  go(next || (user.role === 'lawyer' ? '#/practice' : user.role === 'admin' ? '#/admin' : '#/'));
}

const PORTAL = {
  client: {
    title: 'Sign in', sub: 'Book and manage your consultations.',
    demo: [['client@lawyerup.dev', 'Demo client']],
    footer: h`<p class="small" style="margin-top:14px">New to LawyerUp? <a href="#/register">Create an account</a></p>
      <p class="small muted">Are you an advocate? <a href="#/lawyer/login">Sign in to LawyerUp for Lawyers</a></p>`,
  },
  lawyer: {
    eyebrow: 'LawyerUp for Lawyers', title: 'Sign in to your practice', sub: 'Your schedule, clients, messages and earnings.',
    demo: [['lawyer@lawyerup.dev', 'Demo lawyer']],
    footer: h`<p class="small" style="margin-top:14px">Not on LawyerUp yet? <a href="#/lawyer/signup">Create a lawyer profile</a></p>
      <p class="small muted">Looking for a lawyer? <a href="#/login">Client sign in</a></p>`,
  },
  admin: {
    eyebrow: 'LawyerUp staff', title: 'Admin sign in', sub: 'For the team that verifies advocates. There is no public sign-up.',
    demo: [['admin@lawyerup.dev', 'Demo admin']],
    footer: h`<p class="small muted" style="margin-top:14px">Not staff? <a href="#/login">Client sign in</a> or <a href="#/lawyer/login">lawyer sign in</a>.</p>`,
  },
};

function authShell(portal, inner) {
  const p = PORTAL[portal];
  return h`<div class="auth auth-${portal}"><div class="card glass">
    ${raw(p.eyebrow ? h`<p class="auth-kicker">${p.eyebrow}</p>` : '')}
    <h1>${p.title}</h1><p class="muted" style="margin:-4px 0 18px">${p.sub}</p>
    ${raw(inner)}
  </div></div>`;
}

function signInView(portal) {
  return ({ params }) => {
    if (state.me) { if (portal === 'lawyer' && state.me.role === 'client') showClientAdvocateModal(); else go(homeOf(state.me)); return; }
    if (params.get('error')) setTimeout(() => toast(GOOGLE_ERRORS[params.get('error')] || 'Sign-in failed. Please try again.', true), 50);
    const p = PORTAL[portal];
    app.innerHTML = authShell(portal, h`
      ${raw(portal !== 'lawyer' ? googleButton(params.get('next'), portal === 'admin' ? 'Staff: continue with Google' : 'Continue with Google') : '')}
      <form id="login" class="stack" style="margin-top:${portal !== 'lawyer' ? 16 : 4}px">
        <div><label for="email">${portal === 'lawyer' ? 'Work email' : 'Email'}</label><input id="email" name="email" type="email" autocomplete="email" required /></div>
        <div><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required /></div>
        <button class="btn block">Sign in</button>
      </form>
      <p class="small" style="margin-top:12px"><a href="#/forgot-password?portal=${portal}">Forgot password?</a></p>
      ${raw(p.footer)}
      ${raw(isDemo() ? h`<div class="divider"></div><div class="demo-logins muted">Try it with a demo account:
        ${p.demo.map(([email, label]) => raw(h`<button class="btn ghost sm" data-demo="${email}">${label}</button>`))}</div>` : '')}`);
    const f = $('#login');
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const { user } = await api('/auth/login', { method: 'POST', body: { email: f.email.value, password: f.password.value, portal } });
        afterAuth(user, params);
      } catch (err) {
        if (err.code === 'wrong_portal' && err.details?.href) {
          toast(err.message, true);
          return go(`${err.details.href}?email=${encodeURIComponent(f.email.value)}`);
        }
        fail(err);
      }
    });
    if (params.get('email')) f.email.value = params.get('email'), f.password.focus();
    $$('[data-demo]').forEach((b) => b.addEventListener('click', () => { f.email.value = b.dataset.demo; f.password.value = 'Demo@1234'; f.requestSubmit(); }));
  };
}
const viewLogin = signInView('client');

function viewForgotPassword({ params }) {
  const portal = PORTAL[params.get('portal')] ? params.get('portal') : 'client';
  app.innerHTML = h`<div class="auth auth-${portal}"><div class="card glass">
    <h1>Reset your password</h1>
    <p class="muted" style="margin:-4px 0 18px">We'll email you a 6-digit code. Enter it with a new password.</p>
    <form id="fp" class="stack">
      <div><label for="fp-email">Email</label><input id="fp-email" name="email" type="email" autocomplete="email" required /></div>
      <div id="fp-step2" class="stack hidden">
        <div><label for="fp-code">Code from your email</label><input id="fp-code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code" /></div>
        <div><label for="fp-pass">New password</label><input id="fp-pass" name="password" type="password" autocomplete="new-password" minlength="8" /><div class="hint">At least 8 characters, with a letter and a number.</div></div>
      </div>
      <button class="btn block" id="fp-btn">Email me a code</button>
    </form>
    <p class="small" style="margin-top:14px"><a href="${LOGIN_FOR[portal]}">Back to sign in</a></p>
  </div></div>`;
  const f = $('#fp'); let sent = false;
  f.addEventListener('submit', async (e) => {
    e.preventDefault(); const btn = $('#fp-btn'); btn.disabled = true;
    try {
      if (!sent) {
        const r = await api('/auth/password/forgot', { method: 'POST', body: { email: f.email.value } });
        sent = true; f.email.readOnly = true; $('#fp-step2').classList.remove('hidden'); btn.textContent = 'Set new password';
        f.code.required = true; f.password.required = true;
        toast('If an account uses that email, a code is on its way.');
        if (r.devCode) f.code.value = r.devCode;
        f.code.focus(); return;
      }
      const { user } = await api('/auth/password/reset', { method: 'POST', body: { email: f.email.value, code: f.code.value, password: f.password.value } });
      toast('Password updated.'); afterAuth(user, params);
    } catch (err) { fail(err); } finally { btn.disabled = false; }
  });
}
const viewLawyerLogin = signInView('lawyer');
const viewAdminLogin = signInView('admin');
const homeOf = (u) => (u.role === 'lawyer' ? '#/practice' : u.role === 'admin' ? '#/admin' : '#/find');

const BAR_COUNCILS = ['Bar Council of Maharashtra & Goa', 'Bar Council of Delhi', 'Karnataka State Bar Council', 'Bar Council of Tamil Nadu & Puducherry',
  'Bar Council of Telangana', 'Bar Council of West Bengal', 'Bar Council of Gujarat', 'Bar Council of Uttar Pradesh', 'Other State Bar Council'];

/** Client sign-up: Google or email, then a verified mobile number. */
async function viewRegister({ params }) {
  if (params.get('role') === 'lawyer') return go('#/lawyer/signup');
  if (state.me) return go(homeOf(state.me));
  app.innerHTML = authShell('client', h`
    ${raw(googleButton(params.get('next'), 'Sign up with Google'))}
    <form id="reg" autocomplete="on" style="margin-top:16px">
      <div class="field"><label>Full name</label><input name="name" required maxlength="120" autocomplete="name" /></div>
      <div class="field"><label>Email</label><input name="email" type="email" required autocomplete="email" /></div>
      <div class="field"><label>Mobile number</label><input name="phone" inputmode="numeric" required placeholder="10-digit mobile" autocomplete="tel-national" /><div class="hint">Your lawyer uses this to reach you about the consultation.</div></div>
      <div class="field"><label>Password</label><input name="password" type="password" required minlength="8" autocomplete="new-password" /><div class="hint">At least 8 characters, with a letter and a number.</div></div>
      ${raw(otpBlock())}
      <button class="btn block" id="reg-btn">Email me a code</button>
      <p class="small muted" style="margin-top:10px">By continuing you agree to the <a href="#/terms">Terms</a> and <a href="#/privacy">Privacy Policy</a>.</p>
    </form>
    <p class="small">Already have an account? <a href="#/login">Sign in</a></p>
    <p class="small muted">Are you an advocate? <a href="#/lawyer/signup">Join as a lawyer</a></p>`);
  // The client page reuses the shell's title; give it sign-up wording.
  $('.auth h1').textContent = 'Create your account'; $('.auth h1 + p').textContent = 'Find a lawyer, see the fee and book in minutes.';
  wireSignup('client', params);
}

/** Lawyer sign-up: account details plus enrolment, fee and practice areas. */
async function viewLawyerSignup({ params }) {
  if (state.me) { if (state.me.role === 'client') showClientAdvocateModal(); else go(homeOf(state.me)); return; }
  const { places } = await api(`/places?city=${state.meta.defaultCity}`);
  app.innerHTML = h`<div class="auth auth-lawyer" style="max-width:680px"><div class="card glass">
    <p class="auth-kicker">LawyerUp for Lawyers</p>
    <h1>Create your lawyer profile</h1>
    <p class="muted" style="margin:-4px 0 18px">Your profile goes live after our team checks your enrolment with your State Bar Council.</p>
    <form id="reg" autocomplete="on">
      <h3>Your account</h3>
      <div class="field"><label>Full name</label><input name="name" required maxlength="120" autocomplete="name" placeholder="Adv. Firstname Lastname" /></div>
      <div class="row"><div class="field"><label>Work email</label><input name="email" type="email" required autocomplete="email" /></div>
        <div class="field"><label>Mobile number</label><input name="phone" inputmode="numeric" required placeholder="10-digit mobile" autocomplete="tel-national" /></div></div>
      <div class="field"><label>Password</label><input name="password" type="password" required minlength="8" autocomplete="new-password" /><div class="hint">At least 8 characters, with a letter and a number.</div></div>
      <div class="divider"></div><h3>Enrolment</h3>
      <div class="row"><div class="field"><label>Bar Council</label><select name="barCouncil">${BAR_COUNCILS.map((b) => raw(h`<option>${b}</option>`))}</select></div>
        <div class="field"><label>Enrolment number</label><input name="enrollmentNumber" required placeholder="MAH/1234/2015" /></div></div>
      <div class="row"><div class="field"><label>Year of enrolment</label><input name="enrollmentYear" type="number" min="1950" max="${new Date().getFullYear()}" /></div>
        <div class="field"><label>Years of practice</label><input name="experienceYears" type="number" min="0" max="70" value="0" /></div></div>
      <div class="divider"></div><h3>Your practice</h3>
      <div class="row"><div class="field"><label>Consultation fee (₹)</label><input name="feeRupees" type="number" min="100" max="100000" value="1000" /></div>
        <div class="field"><label>Session length</label><select name="sessionMinutes">${[15, 20, 30, 45, 60].map((m) => raw(`<option ${m === 30 ? 'selected' : ''} value="${m}">${m} min</option>`))}</select></div></div>
      <div class="row"><div class="field"><label>Office area (Mumbai)</label><select name="area">${places.map((p) => raw(h`<option>${p.name}</option>`))}</select></div>
        <div class="field"><label>Languages</label><input name="languages" value="English, Hindi" /><div class="hint">Separate with commas</div></div></div>
      <div class="field"><label>Practice areas (up to 6)</label><div class="chips">${state.meta.specializations.map((s) => raw(h`<label class="check chip"><input type="checkbox" name="spec" value="${s.slug}" /> ${s.name}</label>`))}</div></div>
      <div class="divider"></div>
      ${raw(otpBlock())}
      <button class="btn block" id="reg-btn">Email me a code</button>
      <p class="small muted" style="margin-top:10px">By continuing you agree to the <a href="#/terms">Terms</a> and <a href="#/privacy">Privacy Policy</a>.</p>
    </form>
    <p class="small">Already on LawyerUp? <a href="#/lawyer/login">Sign in to your practice</a></p>
    <p class="small muted">Looking for a lawyer instead? <a href="#/register">Create a client account</a></p>
  </div></div>`;
  wireSignup('lawyer', params);
}

const otpBlock = () => '<div id="otp-step" class="hidden"><div class="field"><label for="otpCode">Code from your email</label><input id="otpCode" name="otpCode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6-digit code" /><div class="hint" id="otp-hint"></div></div></div>';

function wireSignup(role, params) {
  let otpSent = false;
  const f = $('#reg');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#reg-btn'); btn.disabled = true;
    try {
      if (role === 'lawyer' && !otpSent && $$('input[name=spec]:checked').length === 0) throw new Error('Choose at least one practice area.');
      if (!otpSent) {
        if (!f.reportValidity()) return;
        const r = await api('/auth/otp/request', { method: 'POST', body: { email: f.email.value } });
        otpSent = true; $('#otp-step').classList.remove('hidden'); btn.textContent = 'Verify and create account';
        f.email.readOnly = true;
        $('#otp-hint').innerHTML = h`We sent a 6-digit code to <b>${f.email.value}</b>. Check spam if you don't see it. <button type="button" class="link" id="resend">Send again</button>`;
        $('#resend').onclick = async () => { try { const x = await api('/auth/otp/request', { method: 'POST', body: { email: f.email.value } }); if (x.devCode) f.otpCode.value = x.devCode; toast('New code sent.'); } catch (err) { fail(err); } };
        if (r.devCode) f.otpCode.value = r.devCode;   // development only: no email service connected
        f.otpCode.focus(); return;
      }
      const body = { role, name: f.name.value, email: f.email.value, phone: f.phone.value, password: f.password.value, otpCode: f.otpCode.value };
      if (role === 'lawyer') Object.assign(body, {
        barCouncil: f.barCouncil.value, enrollmentNumber: f.enrollmentNumber.value, enrollmentYear: f.enrollmentYear.value || undefined,
        experienceYears: f.experienceYears.value, feeRupees: f.feeRupees.value, sessionMinutes: f.sessionMinutes.value, area: f.area.value,
        languages: f.languages.value.split(',').map((x) => x.trim()).filter(Boolean), specializations: $$('input[name=spec]:checked').map((c) => c.value),
      });
      const { user } = await api('/auth/register', { method: 'POST', body });
      afterAuth(user, params);
    } catch (err) { fail(err); } finally { btn.disabled = false; }
  });
}

// ------------------------------------------------------------------ lawyer workspace
// ------------------------------------------------------------------ lawyer practice portal
const P_ICON = {
  today: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/></svg>',
  schedule: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  appointments: '<svg viewBox="0 0 24 24"><path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>',
  clients: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5"/><path d="M16 5.2a3.5 3.5 0 0 1 0 6.6M18.5 14.8c1.7.8 2.7 2.6 3 5.2"/></svg>',
  messages: '<svg viewBox="0 0 24 24"><path d="M4 5.5h16v11H9l-5 4v-15Z"/></svg>',
  earnings: '<svg viewBox="0 0 24 24"><path d="M7 4h10M7 9h10M7 4c5 0 5 5 0 5l8 11"/></svg>',
  reviews: '<svg viewBox="0 0 24 24"><path d="m12 3.5 2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.8l-5.2 2.7 1-5.8-4.2-4.1 5.8-.8L12 3.5Z"/></svg>',
  availability: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  profile: '<svg viewBox="0 0 24 24"><circle cx="12" cy="9" r="3.5"/><path d="M5 20c1-3.5 3.7-5.5 7-5.5s6 2 7 5.5"/></svg>',
};
const PORTAL_NAV = [
  ['', 'Today', 'today'], ['schedule', 'Schedule', 'schedule'], ['appointments', 'Appointments', 'appointments'],
  ['clients', 'Clients', 'clients'], ['messages', 'Messages', 'messages'], ['earnings', 'Earnings', 'earnings'],
  ['reviews', 'Reviews', 'reviews'], null, ['availability', 'Hours and days off', 'availability'], ['profile', 'Public profile', 'profile'],
];

const addDays = (day, n) => istDay(new Date(`${day}T12:00:00+05:30`).getTime() + n * 86_400_000);
const weekdayOf = (day) => new Date(`${day}T12:00:00+05:30`).getUTCDay();
const mondayOf = (day) => addDays(day, -((weekdayOf(day) + 6) % 7));
const minutesIST = (d) => { const [hh, mm] = fmt(d, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).split(':').map(Number); return hh * 60 + mm; };
const firstName = (n) => n.replace(/^Adv\.\s*/, '').split(' ')[0];
function relTime(start, end) {
  const now = Date.now(); const s = new Date(start).getTime(); const e = new Date(end).getTime();
  if (now >= s && now < e) return 'Happening now';
  if (now >= e) return 'Finished';
  const mins = Math.round((s - now) / 60000);
  if (mins < 60) return `Starts in ${mins} min`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Starts in ${hrs} h ${mins % 60 ? `${mins % 60} min` : ''}`.trim();
  return fmtDateTime(start);
}
const unreadDot = (n) => (n ? h`<span class="badge" title="${n} unread">${n}</span>` : '');

/** The way into the consultation, depending on its mode. */
function joinAction(b, { size = '' } = {}) {
  if (b.status !== 'confirmed' || new Date(b.ends_at) < new Date()) return '';
  if (b.mode === 'video' && b.meeting_url) return h`<a class="btn ${size}" href="${b.meeting_url}" target="_blank" rel="noopener">Join video call</a>`;
  if (b.mode === 'phone' && b.client_phone) return h`<a class="btn ${size}" href="tel:${b.client_phone}">Call ${b.client_phone.replace('+91', '+91 ')}</a>`;
  if (b.mode === 'in_person') return h`<span class="small muted">At your office</span>`;
  return '';
}

/** Shell: sidebar + content. Returns the content element. */
async function portalShell(active, title, { actions = '' } = {}) {
  document.body.classList.add('portal-page');
  let stats = state.portalStats;
  if (!stats || Date.now() - stats.at > 15000) {
    const d = await api('/lawyer/dashboard');
    stats = state.portalStats = { at: Date.now(), ...d.stats, dashboard: d };
  }
  const badge = { messages: stats.unread, appointments: stats.to_complete };
  app.innerHTML = h`
    <div class="portal">
      <aside class="side glass" aria-label="Practice">
        <div class="side-head"><span class="avatar">${initials(state.me.name)}</span>
          <div><b>${state.me.name}</b><span class="micro muted">Your practice</span></div></div>
        <nav class="side-nav">${PORTAL_NAV.map((item) => raw(item === null ? '<div class="side-sep"></div>' : h`
          <a href="#/practice${item[0] ? `/${item[0]}` : ''}" class="${active === item[2] ? 'on' : ''}">${raw(P_ICON[item[2]])}<span>${item[1]}</span>${raw(badge[item[2]] ? h`<span class="badge">${badge[item[2]]}</span>` : '')}</a>`))}
        </nav>
      </aside>
      <section class="portal-main">
        <header class="portal-head"><h1>${title}</h1>${raw(actions)}</header>
        <div id="pc"></div>
      </section>
    </div>`;
  return $('#pc');
}
const refreshStats = () => { state.portalStats = null; };

// ---------- Today
async function viewPractice() {
  if (!requireLogin('lawyer')) return;
  refreshStats();
  const hour = Number(fmt(Date.now(), { hour: '2-digit', hourCycle: 'h23' }));
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const pc = await portalShell('today', `${greet}, ${firstName(state.me.name)}`,
    { actions: h`<span class="muted">${fmt(Date.now(), { weekday: 'long', day: 'numeric', month: 'long' })}</span>` });
  const { today, next, stats, profile, week } = state.portalStats.dashboard;
  const vs = profile.verification_status;
  const delta = stats.last_month_earned ? Math.round(((stats.month_earned - stats.last_month_earned) / stats.last_month_earned) * 100) : null;
  const capacity = (w) => Math.floor(w.open_minutes / profile.session_minutes);
  const nowMin = minutesIST(new Date());

  const attention = [];
  if (vs !== 'verified') attention.push(h`<li><b>${vs === 'pending' ? 'Verification in progress' : 'Verification not approved'}</b><span>${vs === 'pending' ? 'Your profile is hidden from search until we confirm your enrolment.' : profile.verification_note || 'Contact support.'}</span></li>`);
  if (stats.to_complete) attention.push(h`<li><a href="#/practice/appointments?view=to_complete"><b>${stats.to_complete} to mark complete</b><span>Finished consultations waiting for you to close them. Clients can review you once they're complete.</span></a></li>`);
  if (stats.unread) attention.push(h`<li><a href="#/practice/messages"><b>${stats.unread} unread ${stats.unread === 1 ? 'message' : 'messages'}</b><span>Clients are waiting for a reply.</span></a></li>`);
  if (stats.awaiting_payment) attention.push(h`<li><a href="#/practice/appointments?view=awaiting_payment"><b>${stats.awaiting_payment} awaiting payment</b><span>Slots on hold while clients pay. They're released automatically if unpaid.</span></a></li>`);
  const closedDays = week.filter((w) => !w.open_minutes || w.blocked).length;
  if (closedDays >= 5) attention.push(h`<li><a href="#/practice/availability"><b>Few open hours this week</b><span>Clients can only book inside your weekly hours.</span></a></li>`);

  pc.innerHTML = h`
    <div class="today-top">
      <div class="next-card glass">
        ${raw(next ? h`
          <div class="next-label">${relTime(next.starts_at, next.ends_at)}</div>
          <h2>${next.client_name}</h2>
          <div class="muted">${fmtDateTime(next.starts_at)} to ${fmtTime(next.ends_at)}, ${MODE[next.mode].toLowerCase()}</div>
          ${raw(next.issue_summary ? h`<p class="next-topic">${next.issue_summary}</p>` : '')}
          <div class="row" style="margin-top:auto;gap:8px;flex-wrap:wrap">${raw(joinAction(next))}<a class="btn ghost" href="#/bookings/${next.id}">Open booking</a></div>`
        : h`<div class="next-label">Nothing booked yet</div><h2>Your diary is clear</h2>
            <p class="muted">Check that your weekly hours are set so clients can book you.</p>
            <div class="row" style="margin-top:auto"><a class="btn ghost" href="#/practice/availability">Set your hours</a></div>`)}
      </div>
      <div class="kpi-grid">
        <a class="kpi glass" href="#/practice/schedule"><b>${stats.week_count}</b><span>Consultations this week</span></a>
        <a class="kpi glass" href="#/practice/earnings"><b>${rupees(stats.month_earned)}</b><span>Earned this month${delta !== null ? `, ${delta >= 0 ? '+' : ''}${delta}% vs last month` : ''}</span></a>
        <a class="kpi glass" href="#/practice/appointments"><b>${stats.upcoming}</b><span>Upcoming confirmed</span></a>
        <a class="kpi glass" href="#/practice/reviews"><b>${profile.rating_count ? `${profile.rating_avg.toFixed(1)} ★` : 'New'}</b><span>${profile.rating_count} reviews</span></a>
      </div>
    </div>

    <div class="today-grid">
      <section class="card">
        <div class="card-head"><h2>Today</h2><a class="text-link small" href="#/practice/schedule">Open schedule</a></div>
        ${raw(today.length ? h`<ol class="timeline">${today.map((b) => {
          const s = minutesIST(new Date(b.starts_at)); const e = minutesIST(new Date(b.ends_at));
          const state_ = nowMin >= e ? 'past' : nowMin >= s ? 'now' : 'future';
          return raw(h`<li class="${state_}">
            <time>${fmtTime(b.starts_at)}</time>
            <a class="tl-card" href="#/bookings/${b.id}">
              <div class="tl-row"><b>${b.client_name}</b>${raw(statusPill(b.status))}</div>
              <div class="small muted">${MODE[b.mode]}, until ${fmtTime(b.ends_at)}${raw(b.unread ? h` <span class="badge">${b.unread} new</span>` : '')}</div>
              ${raw(b.issue_summary ? h`<div class="small tl-topic">${b.issue_summary}</div>` : '')}
            </a></li>`);
        })}</ol>` : '<div class="empty small" style="padding:36px 0">No consultations today.</div>')}
      </section>
      <div class="stack">
        <section class="card">
          <h3>Needs attention</h3>
          ${raw(attention.length ? h`<ul class="attention">${attention.map(raw)}</ul>` : '<p class="small muted" style="margin:0">You\'re all caught up.</p>')}
        </section>
        <section class="card">
          <div class="card-head"><h3 style="margin:0">Next 7 days</h3><span class="micro muted">booked of open slots</span></div>
          <ul class="week-load">${week.map((w) => {
            const cap = capacity(w); const pct = cap ? Math.min(100, Math.round((w.booked / cap) * 100)) : 0;
            const d = String(w.day).slice(0, 10);
            return raw(h`<li><span>${fmt(`${d}T12:00:00+05:30`, { weekday: 'short', day: 'numeric' })}</span>
              ${raw(w.blocked ? '<span class="load-off">Day off</span>' : !cap ? '<span class="load-off">Closed</span>'
                : h`<span class="load"><i style="width:${pct}%"></i></span><span class="micro mono">${w.booked}/${cap}</span>`)}</li>`);
          })}</ul>
        </section>
      </div>
    </div>`;
}

// ---------- Schedule (week grid)
async function viewSchedule({ params }) {
  if (!requireLogin('lawyer')) return;
  const todayStr = istDay(Date.now());
  const from = params.get('from') || mondayOf(todayStr);
  const pc = await portalShell('schedule', 'Schedule', { actions: h`
    <div class="row" style="flex:0 0 auto;gap:6px">
      <a class="btn ghost sm" href="#/practice/schedule?from=${addDays(from, -7)}" aria-label="Previous week">Previous</a>
      <a class="btn ghost sm" href="#/practice/schedule">This week</a>
      <a class="btn ghost sm" href="#/practice/schedule?from=${addDays(from, 7)}" aria-label="Next week">Next</a>
    </div>` });
  const data = await api(`/lawyer/schedule?from=${from}&days=7`);
  const days = [...Array(7)].map((_, i) => addDays(from, i));
  const toMin = (t) => { const [a, b] = t.split(':').map(Number); return a * 60 + b; };
  let lo = 9 * 60; let hi = 19 * 60;
  for (const r of data.rules) { lo = Math.min(lo, toMin(r.start)); hi = Math.max(hi, toMin(r.end)); }
  for (const b of data.bookings) { lo = Math.min(lo, minutesIST(new Date(b.starts_at))); hi = Math.max(hi, minutesIST(new Date(b.ends_at))); }
  lo = Math.floor(lo / 60) * 60; hi = Math.ceil(hi / 60) * 60;
  const PX = 76; // per hour
  const y = (m) => ((m - lo) / 60) * PX;
  const hours = []; for (let m = lo; m <= hi; m += 60) hours.push(m);
  const nowM = minutesIST(new Date());
  const rangeLabel = `${fmt(`${days[0]}T12:00:00+05:30`, { day: 'numeric', month: 'short' })} to ${fmt(`${days[6]}T12:00:00+05:30`, { day: 'numeric', month: 'short', year: 'numeric' })}`;

  pc.innerHTML = h`
    <div class="sched-meta"><b>${rangeLabel}</b>
      <span class="legend"><i class="lg-open"></i>Open hours <i class="lg-conf"></i>Confirmed <i class="lg-pend"></i>Awaiting payment <i class="lg-done"></i>Completed</span></div>
    <div class="sched-wrap card">
      <div class="sched" style="--rows:${(hi - lo) / 60};--px:${PX}px">
        <div class="sched-times">${hours.map((m) => raw(h`<span style="top:${y(m)}px">${fmt(`2000-01-01T${String(Math.floor(m / 60)).padStart(2, '0')}:00:00+05:30`, { hour: 'numeric' })}</span>`))}</div>
        ${days.map((d) => {
          const wd = weekdayOf(d);
          const block = data.blocks.find((b) => b.day === d);
          const rules = data.rules.filter((r) => r.weekday === wd);
          const bs = data.bookings.filter((b) => istDay(b.starts_at) === d);
          return raw(h`<div class="sched-day ${d === todayStr ? 'is-today' : ''}">
            <div class="sched-dh"><small>${fmt(`${d}T12:00:00+05:30`, { weekday: 'short' })}</small><b>${fmt(`${d}T12:00:00+05:30`, { day: 'numeric' })}</b></div>
            <div class="sched-col" style="height:${y(hi)}px">
              ${hours.map((m) => raw(h`<i class="hl" style="top:${y(m)}px"></i>`))}
              ${raw(block ? h`<div class="sched-off"><span>Day off${block.reason ? `: ${block.reason}` : ''}</span></div>`
                : rules.map((r) => h`<div class="sched-open" style="top:${y(toMin(r.start))}px;height:${y(toMin(r.end)) - y(toMin(r.start))}px"></div>`).join(''))}
              ${bs.map((b) => {
                const s = minutesIST(new Date(b.starts_at)); const e = minutesIST(new Date(b.ends_at));
                return raw(h`<a class="sched-bk st-${b.status}" href="#/bookings/${b.id}" style="top:${y(s)}px;height:${Math.max(22, y(e) - y(s) - 2)}px" title="${b.client_name}, ${fmtTime(b.starts_at)}">
                  <b>${b.client_name}</b><span>${fmtTime(b.starts_at)}, ${MODE[b.mode].toLowerCase()}</span></a>`);
              })}
              ${raw(d === todayStr && nowM >= lo && nowM <= hi ? h`<div class="now-line" style="top:${y(nowM)}px"></div>` : '')}
            </div></div>`);
        })}
      </div>
    </div>
    <p class="small muted" style="margin-top:12px">Times are in IST. Change your weekly hours or block a day in <a href="#/practice/availability">Hours and days off</a>.</p>`;
  const nowEl = $('.now-line'); if (nowEl) nowEl.scrollIntoView({ block: 'center', inline: 'nearest' });
}

// ---------- Appointments
async function viewAppointments({ params }) {
  if (!requireLogin('lawyer')) return;
  const view = params.get('view') || 'upcoming';
  const q = params.get('q') || '';
  const pc = await portalShell('appointments', 'Appointments');
  const data = await api(`/lawyer/appointments?view=${view}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  const TABS = [['upcoming', 'Upcoming'], ['to_complete', 'To mark complete'], ['awaiting_payment', 'Awaiting payment'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
  pc.innerHTML = h`
    <div class="toolbar">
      <div class="tabs">${TABS.map(([k, label]) => raw(h`<button data-v="${k}" class="${k === view ? 'on' : ''}">${label} <span class="count">${data.counts[k]}</span></button>`))}</div>
      <form id="q" class="search-mini"><input name="q" value="${q}" placeholder="Search client or topic" aria-label="Search appointments" /></form>
    </div>
    ${raw(data.appointments.length ? h`<div class="appt-list">${data.appointments.map((b) => raw(h`
      <div class="appt">
        <a class="datebox" href="#/bookings/${b.id}"><small>${fmt(b.starts_at, { month: 'short' })}</small><b>${fmt(b.starts_at, { day: 'numeric' })}</b><small>${fmt(b.starts_at, { weekday: 'short' })}</small></a>
        <a class="appt-main" href="#/bookings/${b.id}">
          <b>${b.client_name}</b> ${raw(unreadDot(b.unread))}
          <div class="small muted">${fmtTime(b.starts_at)} to ${fmtTime(b.ends_at)}, ${MODE[b.mode].toLowerCase()}</div>
          ${raw(b.issue_summary ? h`<div class="small appt-topic">${b.issue_summary}</div>` : '')}
          ${raw(b.status === 'cancelled' && b.cancel_reason ? h`<div class="small muted">Cancelled: ${b.cancel_reason}</div>` : '')}
        </a>
        <div class="appt-side">
          ${raw(view === 'to_complete' ? h`<button class="btn sm" data-complete="${b.id}">Mark complete</button>` : statusPill(b.status))}
          <span class="small mono">${raw(view === 'completed' || view === 'cancelled' ? (b.earned_paise ? h`${rupees(b.earned_paise)} earned` : '<span class="muted">No fee</span>') : h`${rupees(b.fee_paise)}`)}</span>
        </div>
      </div>`))}</div>`
      : h`<div class="empty"><h3>${q ? 'No matches' : 'Nothing here'}</h3><p>${q ? 'Try another name or topic.' : { upcoming: 'New bookings will appear here as soon as clients pay.', to_complete: 'Every finished consultation has been closed.', awaiting_payment: 'No slots are on hold right now.', completed: 'Completed consultations will be listed here.', cancelled: 'No cancellations.' }[view]}</p></div>`)}`;
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => go(`#/practice/appointments?view=${b.dataset.v}`)));
  $('#q').addEventListener('submit', (e) => { e.preventDefault(); const v = e.target.q.value.trim(); go(`#/practice/appointments?view=${view}${v ? `&q=${encodeURIComponent(v)}` : ''}`); });
  $$('[data-complete]').forEach((btn) => btn.addEventListener('click', async () => {
    btn.disabled = true;
    try { await api(`/bookings/${btn.dataset.complete}/complete`, { method: 'POST' }); toast('Marked as complete.'); refreshStats(); render(); }
    catch (e) { fail(e); btn.disabled = false; }
  }));
}

// ---------- Clients
async function viewClients() {
  if (!requireLogin('lawyer')) return;
  const pc = await portalShell('clients', 'Clients');
  const { clients } = await api('/lawyer/clients');
  pc.innerHTML = clients.length ? h`<div class="table-wrap"><table class="data">
      <thead><tr><th>Client</th><th>Consultations</th><th>Last</th><th>Next</th><th class="r">Earned</th></tr></thead>
      <tbody>${clients.map((c) => raw(h`<tr data-href="#/practice/clients/${c.id}">
        <td><div class="who-cell"><span class="avatar sm">${initials(c.name)}</span><a href="#/practice/clients/${c.id}">${c.name}</a></div></td>
        <td class="mono">${c.consultations}</td>
        <td class="muted">${c.last_at ? fmt(c.last_at, { day: 'numeric', month: 'short' }) : 'None yet'}</td>
        <td>${c.next_at ? fmtDateTime(c.next_at) : raw('<span class="muted">None</span>')}</td>
        <td class="r mono">${rupees(c.earned_paise)}</td></tr>`))}</tbody></table></div>`
    : h`<div class="empty"><h3>No clients yet</h3><p>Clients appear here after their first booking.</p></div>`;
  $$('tr[data-href]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a')) go(tr.dataset.href); }));
}

async function viewClient({ path }) {
  if (!requireLogin('lawyer')) return;
  const id = path.split('/')[3];
  const pc = await portalShell('clients', 'Client');
  const { client: c, bookings } = await api(`/lawyer/clients/${id}`);
  $('.portal-head h1').textContent = c.name;
  const earned = bookings.reduce((s, b) => s + b.earned_paise, 0);
  pc.innerHTML = h`
    <div class="grid-2">
      <section class="card"><div class="card-head"><h2>Consultations</h2></div>
        ${raw(bookings.map((b) => h`<a class="booking-row" href="#/bookings/${b.id}">
          <div class="datebox"><small>${fmt(b.starts_at, { month: 'short' })}</small><b>${fmt(b.starts_at, { day: 'numeric' })}</b><small>${fmt(b.starts_at, { year: 'numeric' })}</small></div>
          <div><b>${MODE[b.mode]}</b> <span class="small muted">${fmtTime(b.starts_at)}</span>${raw(b.issue_summary ? h`<div class="small">${b.issue_summary}</div>` : '')}</div>
          <div>${raw(statusPill(b.status))}</div></a>`).join(''))}
      </section>
      <aside class="card glass">
        <div class="profile-head" style="margin:0 0 16px"><span class="avatar">${initials(c.name)}</span><div><b>${c.name}</b><div class="micro muted">Client since ${fmt(c.created_at, { month: 'short', year: 'numeric' })}</div></div></div>
        <dl class="facts" style="grid-template-columns:1fr">
          ${raw(c.phone ? h`<div><dt>Mobile</dt><dd><a href="tel:${c.phone}">${c.phone}</a></dd></div><div><dt>Email</dt><dd><a href="mailto:${c.email}">${c.email}</a></dd></div>`
            : '<div><dt>Contact</dt><dd class="muted">Shown once a booking is paid</dd></div>')}
          <div><dt>Consultations with you</dt><dd>${bookings.filter((b) => ['confirmed', 'completed'].includes(b.status)).length}</dd></div>
          <div><dt>Earned</dt><dd>${rupees(earned)}</dd></div>
        </dl>
      </aside>
    </div>`;
}

// ---------- Messages
async function viewInbox({ params }) {
  if (!requireLogin('lawyer')) return;
  const pc = await portalShell('messages', 'Messages');
  const { threads } = await api('/lawyer/inbox');
  const sel = params.get('b') || threads[0]?.booking_id;
  if (!threads.length) { pc.innerHTML = '<div class="empty"><h3>No messages yet</h3><p>Clients can message you once their booking is confirmed.</p></div>'; return; }
  pc.innerHTML = h`<div class="inbox card">
    <ul class="threads">${threads.map((t) => raw(h`<li><a href="#/practice/messages?b=${t.booking_id}" class="${t.booking_id === sel ? 'on' : ''} ${t.unread ? 'unread' : ''}">
      <span class="avatar sm">${initials(t.client_name)}</span>
      <span class="th-main"><span class="th-top"><b>${t.client_name}</b><small>${fmt(t.last_at, { day: 'numeric', month: 'short' })}</small></span>
        <span class="th-snip">${t.last_from_me ? 'You: ' : ''}${t.last_body}</span></span>${raw(unreadDot(t.unread))}</a></li>`))}</ul>
    <div class="thread" id="thread"></div></div>`;
  const t = threads.find((x) => x.booking_id === sel);
  const box = $('#thread');
  box.innerHTML = h`<div class="thread-head"><div><b>${t.client_name}</b><div class="micro muted">Consultation ${fmtDateTime(t.starts_at)}</div></div><a class="btn ghost sm" href="#/bookings/${t.booking_id}">Open booking</a></div>
    <div class="chat-log" id="log"></div>
    ${raw(['confirmed', 'completed'].includes(t.status) ? '<form class="chat-form" id="chat"><textarea name="body" placeholder="Write a reply…" maxlength="2000" required></textarea><button class="btn">Send</button></form>' : '<div class="small muted" style="padding:14px">This booking is closed for messages.</div>')}`;
  mountChat(t.booking_id, () => refreshStats());
}

/** Polling chat used by the inbox and booking pages. */
async function mountChat(bookingId, onRead) {
  let last = 0; const log = $('#log'); const me = state.me;
  const pull = async () => {
    try {
      const { messages } = await api(`/bookings/${bookingId}/messages?after=${last}`);
      if (!messages.length) { if (!last && !log.children.length) log.innerHTML = '<div class="muted small" id="nomsg" style="margin:auto">No messages yet.</div>'; return; }
      $('#nomsg')?.remove();
      for (const m of messages) {
        log.insertAdjacentHTML('beforeend', h`<div class="msg ${m.sender_id === me.id ? 'me' : ''}">${m.body}<small>${m.sender_id === me.id ? 'You' : m.sender_name}, ${fmtTime(m.created_at)}</small></div>`);
        last = m.id;
      }
      log.scrollTop = log.scrollHeight; onRead?.();
    } catch { /* transient */ }
  };
  await pull(); every(4000, pull);
  const form = $('#chat'); if (!form) return;
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); const body = form.body.value.trim(); if (!body) return;
    form.body.disabled = true;
    try { await api(`/bookings/${bookingId}/messages`, { method: 'POST', body: { body } }); form.body.value = ''; await pull(); }
    catch (err) { fail(err); } finally { form.body.disabled = false; form.body.focus(); }
  });
  form.body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
}

// ---------- Earnings
async function viewEarnings() {
  if (!requireLogin('lawyer')) return;
  const pc = await portalShell('earnings', 'Earnings');
  const { months, totals, items } = await api('/lawyer/earnings');
  const max = Math.max(1, ...months.map((m) => m.earned_paise));
  const thisMonth = months[months.length - 1]; const lastMonth = months[months.length - 2];
  pc.innerHTML = h`
    <div class="kpis">
      <div class="kpi glass"><b>${rupees(thisMonth.earned_paise)}</b><span>This month, ${thisMonth.consultations} consultations</span></div>
      <div class="kpi glass"><b>${rupees(lastMonth.earned_paise)}</b><span>Last month</span></div>
      <div class="kpi glass"><b>${rupees(totals.booked_upcoming)}</b><span>Booked and paid, still to come</span></div>
      <div class="kpi glass"><b>${rupees(totals.all_time)}</b><span>All time</span></div>
    </div>
    <div class="grid-2">
      <section class="card"><div class="card-head"><h2>Last 6 months</h2></div>
        <div class="bars" role="img" aria-label="Monthly earnings">${months.map((m) => raw(h`<div class="bar-col">
          <span class="bar-val mono">${m.earned_paise ? rupees(m.earned_paise) : ''}</span>
          <span class="ebar" style="height:${Math.round((m.earned_paise / max) * 100)}%"></span>
          <span class="bar-lbl">${fmt(`${m.month}-15T12:00:00+05:30`, { month: 'short' })}</span></div>`))}</div>
      </section>
      <aside class="card glass"><h3>How you're paid</h3>
        <p class="small">You keep your full consultation fee. Clients pay LawyerUp's ${state.meta.platformFeePercent}% service fee on top.</p>
        <p class="small">If a client cancels within ${state.meta.freeCancelHours} hours, they get 50% back and you keep your share of the rest${totals.from_late_cancellations ? `. That has added ${rupees(totals.from_late_cancellations)} so far` : ''}.</p>
        <div class="notice small">Payouts to your bank account are simulated in this build.</div>
      </aside>
    </div>
    <section class="card" style="margin-top:16px"><div class="card-head"><h2>Recent earnings</h2></div>
      ${raw(items.length ? h`<div class="table-wrap" style="border:0;background:none"><table class="data"><thead><tr><th>Date</th><th>Client</th><th>Type</th><th class="r">Earned</th></tr></thead><tbody>
        ${items.map((i) => raw(h`<tr data-href="#/bookings/${i.booking_id}"><td>${fmt(i.starts_at, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td><a href="#/bookings/${i.booking_id}">${i.client_name}</a></td>
          <td class="muted">${i.status === 'completed' ? MODE[i.mode] : 'Late cancellation'}</td><td class="r mono">${rupees(i.earned_paise)}</td></tr>`))}</tbody></table></div>`
        : '<p class="muted">Earnings appear here when consultations are completed.</p>')}
    </section>`;
  $$('tr[data-href]').forEach((tr) => tr.addEventListener('click', (e) => { if (!e.target.closest('a')) go(tr.dataset.href); }));
}

// ---------- Reviews
async function viewReviews() {
  if (!requireLogin('lawyer')) return;
  const pc = await portalShell('reviews', 'Reviews');
  const { reviews, distribution } = await api('/lawyer/reviews');
  const total = reviews.length;
  const avg = total ? reviews.reduce((s, r) => s + r.rating, 0) / total : 0;
  pc.innerHTML = h`
    <div class="grid-2" style="grid-template-columns:320px minmax(0,1fr)">
      <aside class="card glass">
        <div class="big-rating">${total ? avg.toFixed(1) : '—'}</div>
        <div class="stars" style="font-size:18px">${total ? stars(avg) : ''}</div>
        <p class="small muted">${total} ${total === 1 ? 'review' : 'reviews'} from completed consultations</p>
        <ul class="dist">${distribution.map((d) => raw(h`<li><span>${d.rating} ★</span><span class="load"><i style="width:${total ? Math.round((d.n / total) * 100) : 0}%"></i></span><span class="micro mono">${d.n}</span></li>`))}</ul>
      </aside>
      <section class="card">${raw(total ? reviews.map((r) => h`<div class="review"><div class="row" style="justify-content:space-between;flex-wrap:nowrap">
          <span><span class="stars">${stars(r.rating)}</span> <b>${r.client_name}</b></span><a class="small muted" href="#/bookings/${r.booking_id}">${fmt(r.created_at, { day: 'numeric', month: 'short', year: 'numeric' })}</a></div>
          <div style="margin-top:4px">${r.comment || raw('<span class="muted">No comment</span>')}</div></div>`).join('')
        : '<div class="empty small">Clients can review you after a completed consultation.</div>')}</section>
    </div>`;
}

// ---------- Hours and days off
async function viewAvailability() {
  if (!requireLogin('lawyer')) return;
  const pc = await portalShell('availability', 'Hours and days off');
  const [{ profile: p }, { rules, blocks }] = await Promise.all([api('/lawyer/profile'), api('/lawyer/availability')]);
  pc.innerHTML = h`
    <div class="grid-2">
      <section class="card"><div class="card-head"><h2>Weekly hours</h2></div>
        <p class="small muted">Clients can book ${p.session_minutes}-minute slots inside these windows (IST). Changes don't affect existing bookings.</p>
        <table class="week" id="week">${[1, 2, 3, 4, 5, 6, 0].map((d) => raw(h`<tr data-day="${d}"><td>${WEEKDAYS[d]}</td><td><div class="wins">${rules.filter((r) => r.weekday === d).map((r) => raw(winRow(r.start, r.end)))}</div>
          <button class="link small" data-add="${d}">Add hours</button></td></tr>`))}</table>
        <button class="btn" id="save-hours" style="margin-top:14px">Save hours</button>
      </section>
      <aside class="card glass"><h2>Days off</h2>
        <p class="small muted">Block a date for court, travel or leave. Clients won't see slots on that day.</p>
        <form id="block"><div class="field"><label>Date</label><input type="date" name="day" required min="${istDay(Date.now())}" /></div>
          <div class="field"><label>Note (only you see this)</label><input name="reason" maxlength="120" placeholder="e.g. High Court hearing" /></div>
          <button class="btn block">Block this day</button></form>
        <div class="divider"></div>
        ${raw(blocks.length ? blocks.map((b) => h`<div class="blocked-day"><div><b>${fmt(`${b.day}T12:00:00+05:30`, { weekday: 'short', day: 'numeric', month: 'short' })}</b>${raw(b.reason ? h`<div class="small muted">${b.reason}</div>` : '')}</div><button class="link small" data-unblock="${b.day}">Remove</button></div>`).join('') : '<p class="small muted">No days blocked.</p>')}
      </aside>
    </div>`;
  const bindRm = () => $$('[data-rm]').forEach((b) => { b.onclick = () => b.closest('.window').remove(); });
  bindRm();
  $$('[data-add]').forEach((b) => b.addEventListener('click', () => { $(`tr[data-day="${b.dataset.add}"] .wins`).insertAdjacentHTML('beforeend', winRow('10:00', '13:00')); bindRm(); }));
  $('#save-hours').addEventListener('click', async () => {
    const out = [];
    $$('#week tr').forEach((tr) => $$('.window', tr).forEach((w) => { const [s, e] = $$('input', w); out.push({ weekday: Number(tr.dataset.day), start: s.value, end: e.value }); }));
    try { await api('/lawyer/availability', { method: 'PUT', body: { rules: out } }); toast('Hours saved.'); refreshStats(); } catch (e) { fail(e); }
  });
  $('#block').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    try { await api('/lawyer/blocks', { method: 'POST', body: { day: f.day.value, reason: f.reason.value || undefined } }); toast('Day blocked.'); render(); } catch (err) { fail(err); }
  });
  $$('[data-unblock]').forEach((b) => b.addEventListener('click', async () => { await api(`/lawyer/blocks/${b.dataset.unblock}`, { method: 'DELETE' }); toast('Day unblocked.'); render(); }));
}

// ---------- Public profile
async function viewPracticeProfile() {
  if (!requireLogin('lawyer')) return;
  const pc = await portalShell('profile', 'Public profile');
  const { profile: p } = await api('/lawyer/profile');
  const vs = p.verification_status;
  pc.innerHTML = h`
    <div class="grid-2">
      <form id="profile" class="card">
        <div class="field"><label>Headline</label><input name="headline" maxlength="140" value="${p.headline || ''}" placeholder="What you help clients with, in one line" /></div>
        <div class="field"><label>About you</label><textarea name="bio" maxlength="3000" rows="7">${p.bio || ''}</textarea></div>
        <div class="row"><div class="field"><label>Consultation fee (₹)</label><input name="feeRupees" type="number" min="100" max="100000" value="${p.fee_paise / 100}" /></div>
          <div class="field"><label>Session length</label><select name="sessionMinutes">${[15, 20, 30, 45, 60].map((m) => raw(`<option value="${m}" ${m === p.session_minutes ? 'selected' : ''}>${m} minutes</option>`))}</select></div>
          <div class="field"><label>Years of practice</label><input name="experienceYears" type="number" min="0" max="70" value="${p.experience_years}" /></div></div>
        <div class="field"><label>Languages</label><input name="languages" value="${p.languages.join(', ')}" /><div class="hint">Separate with commas.</div></div>
        <div class="field"><label>Courts practised</label><input name="courts" value="${(p.courts || []).join(', ')}" placeholder="e.g. Bombay High Court, City Civil Court" /><div class="hint">Separate with commas. Factual information only.</div></div>
        <div class="field"><label>How you consult</label><div class="row" style="gap:18px">${Object.entries(MODE).map(([k, v]) => raw(h`<label class="check" style="flex:0 0 auto"><input type="checkbox" name="mode" value="${k}" ${p.modes.includes(k) ? 'checked' : ''}/> ${v}</label>`))}</div></div>
        <div class="field"><label>Office address</label><input name="officeAddress" maxlength="300" value="${p.office_address || ''}" /><div class="hint">Shown to clients who book an in-person consultation.</div></div>
        <div class="field"><label>Practice areas (up to 6)</label><div class="chips">${state.meta.specializations.map((s) => raw(h`<label class="check chip"><input type="checkbox" name="spec" value="${s.slug}" ${p.specializations.includes(s.slug) ? 'checked' : ''}/> ${s.name}</label>`))}</div></div>
        <button class="btn">Save profile</button>
      </form>
      <aside class="stack">
        <div class="card glass">
          <h3>Verification</h3>
          ${raw(vs === 'verified' ? h`${verifiedBadge(p, true)}<p class="small muted" style="margin-top:8px">${p.bar_council}, enrolment ${p.enrollment_number}</p>`
            : h`<span class="pill ${vs === 'pending' ? '' : 'warn'}">${vs === 'pending' ? 'In review' : 'Not approved'}</span><p class="small muted" style="margin-top:8px">${vs === 'pending' ? 'Your profile goes live once we confirm your enrolment.' : p.verification_note || ''}</p>`)}
        </div>
        <div class="card glass">
          <h3>Clients see</h3>
          <div class="small"><b>${rupees(p.fee_paise)}</b> for ${p.session_minutes} minutes, plus a ${state.meta.platformFeePercent}% service fee at checkout.</div>
          ${raw(vs === 'verified' ? h`<a class="btn ghost block" style="margin-top:14px" href="#/lawyers/${p.user_id}">View your public profile</a>` : '')}
        </div>
      </aside>
    </div>`;
  $('#profile').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = e.target;
    try {
      await api('/lawyer/profile', { method: 'PUT', body: {
        headline: f.headline.value, bio: f.bio.value, feeRupees: f.feeRupees.value, sessionMinutes: f.sessionMinutes.value,
        experienceYears: f.experienceYears.value, officeAddress: f.officeAddress.value,
        languages: f.languages.value.split(',').map((s) => s.trim()).filter(Boolean),
        courts: f.courts.value.split(',').map((s) => s.trim()).filter(Boolean),
        modes: $$('input[name=mode]:checked', f).map((c) => c.value), specializations: $$('input[name=spec]:checked', f).map((c) => c.value),
      } });
      toast('Profile saved.');
    } catch (err) { fail(err); }
  });
}

// ---------- Booking detail, lawyer's view
async function viewLawyerBooking(b) {
  const pc = await portalShell('appointments', b.client_name, { actions: statusPill(b.status) });
  const started = new Date(b.starts_at) <= new Date();
  const canCancel = ['pending_payment', 'confirmed'].includes(b.status) && !started;
  const chatOpen = ['confirmed', 'completed'].includes(b.status);
  pc.innerHTML = h`
    <div class="grid-2">
      <div class="stack">
        <section class="card glass booking-hero">
          <div class="next-label">${b.status === 'confirmed' ? relTime(b.starts_at, b.ends_at) : STATUS[b.status][0]}</div>
          <h2 style="margin:4px 0 2px">${fmtDateTime(b.starts_at)} to ${fmtTime(b.ends_at)}</h2>
          <div class="muted">${MODE[b.mode]}${b.mode === 'in_person' ? `, ${b.office_address || b.lawyer_area}` : ''}${b.reschedule_count ? `. Rescheduled ${b.reschedule_count === 1 ? 'once' : `${b.reschedule_count} times`}` : ''}</div>
          ${raw(b.issue_summary ? h`<p class="next-topic">${b.issue_summary}</p>` : '')}
          <div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap">
            ${raw(joinAction(b))}
            ${raw(b.status === 'confirmed' && !started ? h`<button class="btn ghost" id="reschedule">Reschedule</button><a class="btn ghost" href="${googleCalendarLink(b)}" target="_blank" rel="noopener">Google Calendar</a><a class="btn ghost" href="${calendarLink(b)}" download>.ics</a>` : '')}
            ${raw(b.status === 'confirmed' && started ? '<button class="btn" id="complete">Mark as complete</button>' : '')}
            ${raw(canCancel ? '<button class="btn danger" id="cancel">Cancel consultation</button>' : '')}
          </div>
          ${raw(canCancel ? '<p class="micro muted" style="margin:10px 0 0">If you cancel, the client is refunded in full.</p>' : '')}
          ${raw(b.status === 'cancelled' ? h`<p class="small muted" style="margin:10px 0 0">Cancelled ${fmtDateTime(b.cancelled_at)}${b.cancel_reason ? `: ${b.cancel_reason}` : ''}</p>` : '')}
        </section>
        <section class="card">
          <div class="card-head"><h3 style="margin:0">Private notes</h3><span class="micro muted" id="note-state">Only you can see these</span></div>
          <textarea id="notes" rows="6" maxlength="5000" placeholder="Facts, documents to ask for, next steps…">${b.lawyer_notes || ''}</textarea>
          <div class="hint">Saved automatically. Don't store Aadhaar numbers or copies of documents here.</div>
        </section>
        ${raw(b.documents?.length ? h`<section class="card"><h3>Shared papers</h3><div class="doc-list">${b.documents.map((d) => raw(h`<a href="/api/bookings/${b.id}/documents/${d.id}" target="_blank" rel="noopener">${d.filename}</a>`))}</div><div class="hint">Review documents only as needed for this consultation.</div></section>` : '')}
        ${raw(b.status === 'completed' ? h`<section class="card"><div class="card-head"><h3 style="margin:0">Client takeaway</h3><span class="micro muted" id="summary-state">Visible to the client</span></div><textarea id="summary" rows="6" maxlength="5000" placeholder="Summarise the discussion, agreed next steps and any follow-up the client should consider.">${b.lawyer_summary || ''}</textarea><div class="hint">Keep it factual. Do not include identity numbers or confidential documents.</div></section>` : '')}
        ${raw(chatOpen ? `<section class="card"><h3>Messages</h3>
          <div class="chat"><div class="chat-log" id="log"></div>
          <form class="chat-form" id="chat"><textarea name="body" placeholder="Write a message…" maxlength="2000" required></textarea><button class="btn">Send</button></form></div></section>`
          : '<section class="card"><h3>Messages</h3><p class="small muted" style="margin:0">Messaging opens once the client has paid.</p></section>')}
      </div>
      <aside class="stack">
        <section class="card glass">
          <div class="profile-head" style="margin:0 0 14px"><span class="avatar">${initials(b.client_name)}</span>
            <div><b>${b.client_name}</b><div class="micro muted">${b.previous_consultations ? `${b.previous_consultations} earlier ${b.previous_consultations === 1 ? 'consultation' : 'consultations'} with you` : 'First consultation with you'}</div></div></div>
          <dl class="facts" style="grid-template-columns:1fr">
            ${raw(b.client_phone ? h`<div><dt>Mobile</dt><dd><a href="tel:${b.client_phone}">${b.client_phone}</a></dd></div><div><dt>Email</dt><dd><a href="mailto:${b.client_email}">${b.client_email}</a></dd></div>`
              : '<div><dt>Contact</dt><dd class="muted">Shown once the client pays</dd></div>')}
          </dl>
          <a class="btn ghost block sm" style="margin-top:14px" href="#/practice/clients/${b.client_id}">Client history</a>
        </section>
        <section class="card">
          <h3>Fee</h3>
          <table class="breakdown"><tr class="total"><td>Your fee</td><td>${rupees(b.fee_paise)}</td></tr></table>
          ${raw(b.payment ? h`<p class="small muted" style="margin:8px 0 0">Client payment: ${b.payment.status}${b.payment.refunded_paise ? `, ${rupees(b.payment.refunded_paise)} refunded` : ''}</p>` : '')}
        </section>
      </aside>
    </div>`;

  let saveTimer; const notes = $('#notes'); const st = $('#note-state');
  const saveNotes = async () => {
    try { await api(`/bookings/${b.id}/notes`, { method: 'PUT', body: { notes: notes.value } }); st.textContent = `Saved ${fmtTime(new Date())}`; }
    catch (e) { st.textContent = 'Not saved'; fail(e); }
  };
  notes.addEventListener('input', () => { st.textContent = 'Saving…'; clearTimeout(saveTimer); saveTimer = setTimeout(saveNotes, 800); });
  notes.addEventListener('blur', () => { if (st.textContent === 'Saving…') { clearTimeout(saveTimer); saveNotes(); } });
  const summary = $('#summary'); const summaryState = $('#summary-state'); let summaryTimer;
  const saveSummary = async () => { try { await api(`/bookings/${b.id}/summary`, { method: 'PUT', body: { summary: summary.value } }); summaryState.textContent = `Saved ${fmtTime(new Date())}`; } catch (e) { summaryState.textContent = 'Not saved'; fail(e); } };
  summary?.addEventListener('input', () => { summaryState.textContent = 'Saving…'; clearTimeout(summaryTimer); summaryTimer = setTimeout(saveSummary, 800); });
  summary?.addEventListener('blur', () => { if (summaryState.textContent === 'Saving…') { clearTimeout(summaryTimer); saveSummary(); } });

  $('#reschedule')?.addEventListener('click', () => openReschedule(b, () => { refreshStats(); render(); }));
  $('#complete')?.addEventListener('click', async () => {
    try { await api(`/bookings/${b.id}/complete`, { method: 'POST' }); toast('Marked as complete.'); refreshStats(); render(); } catch (e) { fail(e); }
  });
  $('#cancel')?.addEventListener('click', async () => {
    const reason = prompt('Reason for cancelling (shown to the client):');
    if (reason === null) return;
    try { await api(`/bookings/${b.id}/cancel`, { method: 'POST', body: { reason: reason || undefined } }); toast('Cancelled. The client will be refunded in full.'); refreshStats(); render(); }
    catch (e) { fail(e); }
  });
  if (chatOpen) mountChat(b.id, () => refreshStats());
}

const winRow = (s, e) => h`<div class="window"><input type="time" value="${s}" step="900" /> to <input type="time" value="${e}" step="900" /><button class="link small" data-rm>Remove</button></div>`;

// ------------------------------------------------------------------ admin
async function viewAdmin({ params }) {
  if (!requireLogin('admin')) return;
  const status = params.get('status') || 'pending';
  loading();
  const [{ stats }, { lawyers }] = await Promise.all([api('/admin/stats'), api(`/admin/lawyers?status=${status}`)]);
  app.innerHTML = h`
    <h1>Admin</h1>
    <div class="kpis">
      <div class="kpi glass"><b>${stats.verified_lawyers}</b><span>Verified lawyers</span></div>
      <div class="kpi glass"><b>${stats.pending_lawyers}</b><span>Awaiting verification</span></div>
      <div class="kpi glass"><b>${stats.clients}</b><span>Clients</span></div>
      <div class="kpi glass"><b>${stats.confirmed_bookings}</b><span>Confirmed bookings</span></div>
      <div class="kpi glass"><b>${rupees(stats.gmv_paise)}</b><span>Net payments</span></div>
    </div>
    <h2>Lawyer verification</h2>
    <p class="small muted">Check each enrolment number against the State Bar Council roll before approving. Decisions are recorded in the audit log.</p>
    <div class="tabs">${['pending', 'verified', 'rejected'].map((s) => raw(h`<button data-s="${s}" class="${s === status ? 'on' : ''}">${s[0].toUpperCase() + s.slice(1)}</button>`))}</div>
    ${raw(lawyers.length ? h`<div class="table-wrap"><table class="compare"><tr><th style="width:auto">Lawyer</th><th style="width:auto">Enrolment</th><th style="width:auto">Contact</th><th style="width:auto">Identity</th><th style="width:auto"></th></tr>
      ${lawyers.map((l) => raw(h`<tr><td><b>${l.name}</b><div class="small muted">${l.area || ''}, ${l.city} · ${l.experience_years} yrs</div></td>
        <td><span class="mono">${l.enrollment_number}</span><div class="small muted">${l.bar_council}${l.enrollment_year ? ` · ${l.enrollment_year}` : ''}</div></td>
        <td class="small">${l.email}<br>${l.phone}</td><td><span class="pill ${l.kyc_status === 'verified' ? 'solid' : 'dim'}">${l.kyc_status.replace('_', ' ')}</span></td>
        <td>${raw(status === 'pending' ? h`<div class="row" style="flex-wrap:nowrap"><button class="btn sm" data-v="${l.id}" data-d="verified">Approve</button><button class="btn ghost sm" data-v="${l.id}" data-d="rejected">Reject</button></div>` : h`<span class="small muted">${l.verification_note || ''}</span>`)}</td></tr>`))}
      </table></div>` : '<div class="empty">Nothing here.</div>')}`;
  app.insertAdjacentHTML('beforeend','<section class="section"><h2>Support inbox</h2><div id="support-inbox"></div></section>');
  loadSupport($('#support-inbox'));
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => go(`#/admin?status=${b.dataset.s}`)));
  $$('[data-v]').forEach((b) => b.addEventListener('click', async () => {
    const note = b.dataset.d === 'rejected' ? prompt('Reason shown to the lawyer:') : '';
    if (note === null) return;
    try { await api(`/admin/lawyers/${b.dataset.v}/verification`, { method: 'POST', body: { decision: b.dataset.d, note: note || undefined } }); toast(`Lawyer ${b.dataset.d}.`); render(); }
    catch (e) { fail(e); }
  }));
}

// ------------------------------------------------------------------ marketing pages
const FAQ = [
  ['How much does a consultation cost?', 'Each advocate sets their own fee for a fixed session length, shown on their profile and in search results. LawyerUp adds a 10% service fee, and the total is shown before you pay. There is nothing else to pay for the consultation itself.'],
  ['How do I know a lawyer is genuine?', 'Before a profile goes live, our team checks the advocate\'s enrolment number with their State Bar Council. Only verified advocates can accept bookings. Sample profiles are fictional.'],
  ['What happens after I book?', 'You get a confirmation straight away. For video consultations a private meeting link appears in your booking; for phone consultations the lawyer calls your registered number; for in-person meetings you\'ll see the office address. You can message your lawyer once the booking is confirmed.'],
  ['Can I cancel?', 'Yes. Cancel at least 4 hours before the start for a full refund, or later for a 50% refund. If your lawyer cancels, you always get a full refund.'],
  ['Should I share documents or ID?', 'Not on LawyerUp at this stage. Keep the topic you enter general, and share confidential documents only through a channel your lawyer confirms. We never ask for your Aadhaar number.'],
  ['Is a consultation the same as hiring a lawyer?', 'No. A consultation is a paid session to understand your situation and options. If you decide to engage the advocate further, you agree terms with them directly.'],
];
const faqList = (items = FAQ) => h`<div class="faq">${items.map(([q, a]) => raw(h`<details><summary>${q}</summary><p>${a}</p></details>`))}</div>`;

function policyList() {
  const m = state.meta;
  return h`<ul class="policy">
    <li><b>${m.freeCancelHours}+ hours before</b><span>Cancel for a full refund.</span></li>
    <li><b>Within ${m.freeCancelHours} hours</b><span>Cancel for a 50% refund.</span></li>
    <li><b>Lawyer cancels</b><span>Full refund, always.</span></li>
    <li><b>While you pay</b><span>Your time slot is held for ${m.bookingHoldMinutes} minutes so nobody else can take it.</span></li>
  </ul>`;
}

function calculator() {
  return h`<div class="calculator">
    <label>Example consultation
      <input type="range" min="500" max="5000" step="250" value="1500" aria-valuetext="₹1,500">
    </label>
    <div aria-live="polite">${raw(receipt(null))}</div>
  </div>`;
}
app.addEventListener('input', e => {
  if (!e.target.matches('.calculator input')) return;
  const amount = e.target.valueAsNumber * 100;
  e.target.setAttribute('aria-valuetext', rupees(amount));
  $('[aria-live]',e.target.closest('.calculator')).innerHTML = receipt(null, amount);
});

function receipt(l, amount = 150000) {
  const service = Math.round(amount * state.meta.platformFeePercent / 100);
  return h`<div class="receipt" aria-label="Example fee breakdown">
    <div class="small muted" style="margin-bottom:6px">${l ? `${l.name}, ${l.session_minutes}-minute consultation` : 'Fee breakdown'}</div>
    <div class="line"><span>Consultation fee</span><span class="num">${rupees(l?.price.fee_paise ?? amount)}</span></div>
    <div class="line"><span>LawyerUp service fee (${state.meta.platformFeePercent}%)</span><span class="num">${rupees(l?.price.platform_fee_paise ?? service)}</span></div>
    <div class="total"><span>You pay</span><b class="num">${rupees(l?.price.total_paise ?? (amount + service))}</b></div>
  </div>`;
}

function stepsBlock(steps) {
  return h`<div class="steps">${steps.map(([t, d]) => raw(h`<div class="step glass"><h3>${t}</h3><p>${d}</p></div>`))}</div>`;
}
const CLIENT_STEPS = [
  ['Search near you', 'Enter your area and what the problem is about. You\'ll see verified advocates nearby with their fee, experience and languages.'],
  ['Compare and choose a time', 'Put up to three lawyers side by side, then pick an open slot for a video call, phone call or office visit.'],
  ['Pay and talk', 'Pay the fee shown and your booking is confirmed. Message your lawyer before the session if you need to.'],
];

async function viewHome() {
  const m = state.meta;
  const [{ places }, top] = await Promise.all([
    api(`/places?city=${m.defaultCity}`),
    api(`/lawyers?city=${m.defaultCity}&radiusKm=50&sort=rating`).catch(() => ({ lawyers: [] })),
  ]);
  if (parseHash().path !== '/') return;
  const featured = top.lawyers.slice(0, 3);
  const hero = top.lawyers.find((l) => l.modes.includes('video') && l.fee_paise <= 200000) || featured[0];
  const specs = m.specializations;

  app.innerHTML = h`
    <section class="hero"><div class="wrap hero-grid">
      <div>
        <h1 class="display">Talk to the right lawyer. Know the fee first.</h1>
        <p class="lede">${m.counts.lawyers ? 'Compare verified Mumbai advocates, fees and open times before you book.' : 'Explore sample consultations in Mumbai, see the full cost and get notified when a verified advocate matches your search.'}</p>
        ${raw(isDemo() ? '<p class="small muted" style="margin-top:-8px">You\'re viewing a product demo. Every lawyer here is a fictional sample, and nothing you book is real.</p>' : '')}
        <form class="hero-search glass" id="hero-search" autocomplete="off">
          <label class="field-inline"><span>Area</span><input name="area" list="hero-places" placeholder="e.g. Bandra West" /></label>
          <datalist id="hero-places">${places.map((p) => raw(h`<option value="${p.name}">`))}</datalist>
          <label class="field-inline"><span>Your issue</span><select name="specialization"><option value="">Any area of law</option>${specs.map((s) => raw(h`<option value="${s.slug}">${s.name}</option>`))}</select></label>
          <button class="btn">Find lawyers</button>
        </form>
        <div class="hero-note">
          <span>${raw(ICON.shield)}${isDemo() ? 'Demo with sample lawyers' : 'Bar Council enrolment checked'}</span>
          <span>${raw(ICON.receipt)}Fee shown before you pay</span>
          <span>${raw(ICON.clock)}Free cancellation up to ${m.freeCancelHours} hours before</span>
        </div>
      </div>
      ${raw(hero ? h`<div class="fee-stack">
        <div class="ghost-card glass" aria-hidden="true"></div>
        <a class="fee-card glass" href="#/lawyers/${hero.id}" style="display:block;text-decoration:none" aria-label="View ${hero.name}">
          <div class="who">${raw(avatar({ name: hero.name, photo_url: hero.photo_url }))}
            <div><b>${hero.name}</b><span class="small muted">${hero.area}, ${hero.experience_years} years in practice</span></div></div>
          ${verifiedBadge(hero)}
          <div class="slot-preview" id="hero-slots"><span>&nbsp;</span><span>&nbsp;</span><span>&nbsp;</span></div>
          <div class="small muted">${hero.session_minutes}-minute ${MODE.video.toLowerCase()}</div>
          <div class="fee-figure">${rupees(hero.price.total_paise)}</div>
          <div class="caption">${rupees(hero.price.fee_paise)} consultation fee plus ${rupees(hero.price.platform_fee_paise)} service fee. Nothing added at checkout.</div>
        </a></div>` : h`<div class="fee-stack"><div class="fee-card glass">${raw(calculator())}
          <p class="small muted" style="margin:12px 0 0">We're verifying the first advocates in Mumbai. Join the waitlist from Find a lawyer and we'll let you know when a match is available.</p></div></div>`)}
    </div></section>

    <section class="section"><div class="wrap">
      <div class="section-head"><h2>What do you need help with?</h2>
        <p>Choose an area of law to see the advocates who practise it, nearest first.</p></div>
      <nav class="areas" aria-label="Areas of law">${(specs.length ? specs : m.specializations.map((x) => ({ ...x, lawyer_count: 0 }))).map((s) => raw(h`<a href="#/find?specialization=${s.slug}">${s.name}<span>${s.lawyer_count ? `${s.lawyer_count} ${s.lawyer_count === 1 ? 'lawyer' : 'lawyers'}` : 'Explore →'}</span></a>`))}</nav>
    </div></section>

    <section class="section" style="padding-top:0"><div class="wrap">
      <div class="fees-panel glass">
        <div><h2>The fee you see is the fee you pay.</h2>
          <p class="lede" style="font-size:17px">Every advocate sets their own price for a fixed session. We add a ${m.platformFeePercent}% service fee and show the total before you pay.</p>
          ${raw(policyList())}</div>
        ${raw(hero ? calculator() : h`<div class="card preview"><p class="eyebrow">Sample consultation</p><h3>Property &amp; real estate</h3><p>Bandra West · 30 minutes</p><a class="btn" href="#/sample/0">Try a booking</a></div>`)}
      </div>
    </div></section>

    ${raw(featured.length ? h`<section class="section" style="padding-top:0"><div class="wrap">
      <div class="section-link"><h2>Advocates in Mumbai</h2><a class="text-link" href="#/find">See all ${m.counts.lawyers} lawyers</a></div>
      <div class="featured">${featured.map((l) => raw(h`<a class="feature glass" href="#/lawyers/${l.id}">
        <div class="top"><div class="avatar">${initials(l.name)}</div><div><b>${l.name}</b><span class="small muted">${l.area}</span></div></div>
        <p class="small" style="margin:0">${l.headline || ''}</p>
        <div class="chips">${l.specializations.slice(0, 2).map((s) => raw(h`<span class="chip">${s.name}</span>`))}</div>
        <div class="foot"><span class="small">${l.rating_count ? `${l.rating_avg.toFixed(1)} ★  ${l.rating_count} reviews` : 'New'}</span><span><b>${rupees(l.fee_paise)}</b> <span class="small muted">/ ${l.session_minutes} min</span></span></div>
      </a>`))}</div>
    </div></section>` : '')}

    <section class="section" style="padding-top:0"><div class="wrap trust">
      <div>${raw(ICON.shield)}<h3>Checked advocates</h3><p>Before a profile goes live, we confirm the advocate's enrolment with their State Bar Council.</p></div>
      <div>${raw(ICON.lock)}<h3>Private by default</h3><p>We never ask for your Aadhaar number. Messages are visible only to you and your lawyer.</p></div>
      <div>${raw(ICON.receipt)}<h3>No surprises</h3><p>The total is shown before you pay, refunds follow a clear policy, and lawyer cancellations are always refunded in full.</p></div>
    </div></section>

    <section class="section" style="padding-top:0"><div class="wrap">
      <div class="band dark"><div><h2>Are you an advocate?</h2>
        <p style="font-size:17px;max-width:32em;margin:0">Set your fee, your hours and how you consult. Clients book and pay upfront, and you keep your full consultation fee.</p></div>
        <div class="row" style="flex:0 0 auto"><a class="btn lg" href="#/lawyer/signup">Create a lawyer profile</a><a class="btn lg ghost" href="#/for-lawyers">Learn more</a></div>
      </div>
    </div></section>

    <section class="section" style="padding-top:0"><div class="wrap">
      <div class="band glass"><div><h2>Need more detail?</h2><p class="muted" style="margin:0">Read the full booking guide or browse the Help centre.</p></div><div class="row"><a class="btn ghost" href="#/how-it-works">How it works</a><a class="btn" href="#/help">Help centre</a></div></div>
    </div></section>`;

  $('#hero-search').addEventListener('submit', (e) => {
    e.preventDefault();
    const p = new URLSearchParams();
    for (const [k, v] of new FormData(e.target)) if (v) p.set(k, v);
    go(`#/find${p.toString() ? `?${p}` : ''}`);
  });

  if (hero) {
    // Fill the hero card with the lawyer's next real open times.
    for (let i = 0; i < 7; i++) {
      const { slots } = await api(`/lawyers/${hero.id}/slots?date=${istDay(Date.now() + i * 86_400_000)}`);
      const open = slots.filter((x) => x.available).slice(0, 3);
      if (open.length) {
        const el = $('#hero-slots'); if (!el) return;
        el.innerHTML = open.map((x, j) => h`<span class="${j === 0 ? 'on' : ''}">${fmt(x.startsAt, { weekday: 'short' })} ${fmtTime(x.startsAt)}</span>`).join('');
        break;
      }
    }
  }
}

function viewHow({ params }) {
  app.innerHTML = h`
    <div class="wrap">
      <section class="page-hero" style="padding-top:140px"><h1 class="display">How LawyerUp works</h1>
        <p class="lede">From a search to a confirmed consultation in a few minutes, with the price clear at every step.</p></section>
      ${raw(stepsBlock(CLIENT_STEPS))}
      <section class="preview card"><p class="eyebrow">Sample booking</p>
        <h2>Property consultation · 30 min</h2><p>Ananya Desai · Bandra West · ${fmtDateTime(sampleSlots(0)[0])} IST</p>
        <a class="btn" href="#/sample/0">Choose a sample time</a></section>
      <section class="section" id="fees"><div class="fees-panel glass">
        <div><h2>Fees and refunds</h2>
          <p class="lede" style="font-size:17px">Advocates set their own fee for a fixed session length. LawyerUp adds a ${state.meta.platformFeePercent}% service fee, and you see the total before you pay.</p>
          ${raw(policyList())}</div>
        ${raw(receipt(null))}
      </div></section>
      <section class="section" style="padding-top:0">
        <div class="section-head"><h2>During your consultation</h2><p>What to expect for each way of meeting.</p></div>
        <div class="trust">
          <div><h3>Video call</h3><p>A private meeting link appears in your booking once it's confirmed. Join from your phone or computer at the scheduled time.</p></div>
          <div><h3>Phone call</h3><p>Your lawyer calls the mobile number you registered with, at the time you booked.</p></div>
          <div><h3>In person</h3><p>The office address is in your booking. Arrive a few minutes early with any papers your lawyer asked for.</p></div>
        </div>
      </section>
      <section class="section" style="padding-top:0"><div class="band glass"><div><h2>Have a question?</h2><p class="muted" style="margin:0">Browse the full client, advocate and payments FAQ in the Help centre.</p></div><a class="btn" href="#/help">Open Help</a></div></section>
      <div class="band glass" style="margin-bottom:40px"><div><h2>Ready when you are</h2><p class="muted" style="margin:0">Search verified advocates near you.</p></div><a class="btn lg" href="#/find">Find a lawyer</a></div>
    </div>`;
  if (params.get('s')) setTimeout(() => document.getElementById(params.get('s'))?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
}

function workspacePreview() {
  return `<details class="preview workspace-example"><summary>Preview the advocate workspace</summary>
    <p class="eyebrow">Sample schedule · Monday</p>
    <div><b>10:00 am</b> Video consultation · 30 min</div>
    <div><b>11:30 am</b> Court appearance · Blocked</div>
    <div><b>4:00 pm</b> Open for bookings</div>
    <p>To get started, add your enrolment details, practice areas and fees. Set weekly hours before submitting your profile for review.</p></details>`;
}
function viewForLawyers() {
  const m = state.meta;
  app.innerHTML = h`
    <div class="wrap">
      <section class="page-hero" style="padding-top:140px"><h1 class="display">Practise on your own terms.</h1>
        <p class="lede">Reach clients in your city who are ready to book. You set the fee, the hours and how you consult. They pay before the session.</p>
        <div class="row" style="max-width:460px;margin-top:8px"><a class="btn lg" href="#/lawyer/signup">Create a lawyer profile</a><a class="btn lg ghost" href="#/lawyer/login">Sign in</a></div>
        ${raw(workspacePreview())}</section>
      <section class="section" style="padding-top:20px"><div class="trust">
        <div>${raw(ICON.receipt)}<h3>Keep your full fee</h3><p>Clients pay a ${m.platformFeePercent}% service fee on top of your price. Your consultation fee is yours.</p></div>
        <div>${raw(ICON.clock)}<h3>Your calendar</h3><p>Publish weekly hours, block court days, and choose 15 to 60-minute sessions. Double bookings can't happen.</p></div>
        <div>${raw(ICON.shield)}<h3>Paid before you start</h3><p>Every booking is paid upfront. If a client cancels late, you're still compensated under the refund policy.</p></div>
      </div></section>
      <section class="section" style="padding-top:0">
        <div class="section-head"><h2>Going live</h2><p>Most profiles are reviewed within two working days.</p></div>
        ${raw(stepsBlock([
          ['Create your profile', 'Add your enrolment details, practice areas, languages, fee and office area.'],
          ['We verify your enrolment', 'Our team checks your enrolment number against your State Bar Council roll.'],
          ['Start taking bookings', 'Your profile appears in search. Manage consultations, hours and messages from your workspace.'],
        ]))}
      </section>
      <div class="band dark" style="margin-bottom:40px"><div><h2>Join the first advocates in Mumbai</h2><p style="font-size:17px;margin:0">It takes about five minutes to set up.</p></div><a class="btn lg" href="#/lawyer/signup">Create a lawyer profile</a></div>
    </div>`;
}

function prosePage(title, lede, body, draft = false) {
  app.innerHTML = h`<div class="wrap">
    <section class="page-hero" style="padding-top:140px;padding-bottom:24px"><h1 class="display">${title}</h1>${raw(lede ? h`<p class="lede">${lede}</p>` : '')}</section>
    ${raw(draft && isDemo() ? '<div class="notice draft-note prose">Draft for the development build. This text must be reviewed by counsel before launch.</div>' : '')}
    <article class="prose" style="padding-bottom:80px">${raw(body)}</article></div>`;
}

const viewAbout = () => prosePage('Legal help should be easy to find.', 'LawyerUp started with a simple frustration: finding a good lawyer usually means asking around, calling offices and never quite knowing what a first conversation will cost.', `
  <p>We list verified advocates with the things you need to decide: what they practise, where they are, which languages they speak and exactly what a consultation costs. You can compare them side by side and book an open time straight away.</p>
  <h2>Starting in Mumbai</h2><p>We're launching with advocates across Mumbai, Thane and Navi Mumbai, and expanding to other Indian cities next.</p>
  <h2>What we don't do</h2><p>LawyerUp is not a law firm and doesn't give legal advice. Advocates on LawyerUp are independent professionals, and the advice you receive comes from them.</p>`);

const FAQ_CLIENT = FAQ.filter(([q]) => !/cost|cancel|payment/i.test(q));
const FAQ_PAYMENTS = FAQ.filter(([q]) => /cost|cancel|payment/i.test(q));
const FAQ_ADVOCATES = [
  ['How do I join?', 'Create an advocate account, add your enrolment details and practice information, then wait for our team to check the State Bar Council enrolment before your profile is published.'],
  ['When do I get paid?', 'Clients pay before the consultation. Your consultation fee is recorded in your practice workspace and paid out according to the configured payment settlement process.'],
  ['Can I control my hours?', 'Yes. Publish weekly windows and block court days or leave from your practice workspace. Clients only see bookable times.'],
];
const viewHelp = () => {
  app.innerHTML = h`<div class="wrap"><section class="page-hero" style="padding-top:140px"><h1 class="display">Help</h1><p class="lede">Answers for clients, advocates and payments.</p></section>
    <div class="tabs help-tabs"><button class="on" data-help="clients">Clients</button><button data-help="advocates">Advocates</button><button data-help="payments">Payments &amp; refunds</button></div>
    <div id="help-faq">${raw(faqList(FAQ_CLIENT))}</div>
    <div class="notice" style="margin:40px 0 80px;max-width:860px">Can't find what you need? <a href="#/contact">Contact support</a> and include your booking date if it's about a consultation.</div></div>`;
  const sets = { clients: FAQ_CLIENT, advocates: FAQ_ADVOCATES, payments: FAQ_PAYMENTS };
  $$('.help-tabs button').forEach((b) => b.addEventListener('click', () => { $$('.help-tabs button').forEach((x) => x.classList.toggle('on', x === b)); $('#help-faq').innerHTML = faqList(sets[b.dataset.help]); }));
};

const viewPrivacy = () => prosePage('Privacy', 'How LawyerUp handles your information.', `
  <h2>What we collect</h2><ul><li>Your name, email address and mobile number, to create your account.</li><li>Your bookings, payments and the messages you exchange with your lawyer.</li><li>For advocates: enrolment details and profile information you choose to publish.</li></ul>
  <h2>What we don't collect</h2><p>We never ask for your Aadhaar number, and we don't store card details. Identity checks and payments are handled by licensed partners who give us only a confirmation.</p>
  <h2>Who can see your messages</h2><p>Only you and the lawyer you booked. LawyerUp staff can't read consultation messages.</p>
  <h2>Your choices</h2><p>You can ask us to export or delete your account data at any time through the <a href="#/contact">contact form</a>.</p>`, true);

const viewTerms = () => prosePage('Terms', 'The basics of using LawyerUp.', `
  <h2>Consultations</h2><p>A consultation is a paid session with an independent advocate. LawyerUp provides the booking service and doesn't give legal advice.</p>
  <h2>Fees and refunds</h2><p>You pay the advocate's fee plus a ${state.meta.platformFeePercent}% service fee when you book. Cancel at least ${state.meta.freeCancelHours} hours before the start for a full refund, or later for a 50% refund. If the advocate cancels, you get a full refund.</p>
  <h2>Advocates</h2><p>Advocates must hold a valid enrolment with a State Bar Council and keep their profile accurate. Profiles are verified before they appear in search.</p>
  <h2>Acceptable use</h2><p>Don't misuse the service, impersonate others, or share content that is unlawful or harmful.</p>`, true);

const viewRefunds = () => prosePage('Cancellation and refunds', 'What happens to your money if plans change.', `
  <h2>When you cancel</h2><p>Cancel at least ${state.meta.freeCancelHours} hours before the consultation starts and you get a full refund, including the service fee. Cancel later than that and you get 50% back. Once a consultation has started it can't be cancelled.</p>
  <h2>When the advocate cancels</h2><p>If the advocate cancels, or doesn't join, you get a full refund. Write to us within 7 days of a missed consultation and we'll sort it out.</p>
  <h2>Rescheduling</h2><p>You can move a confirmed consultation to another open time with the same advocate up to ${state.meta.freeCancelHours} hours before it starts, at no cost, up to twice.</p>
  <h2>How refunds are paid</h2><p>Refunds go back to the card, UPI account or bank account you paid with. They are started straight away and usually reach you in 5 to 7 working days, depending on your bank.</p>
  <h2>Double payments</h2><p>If you're charged twice for the same booking, the extra payment is refunded in full automatically.</p>
  <h2>Questions</h2><p><a href="#/contact">Contact support</a> with your booking details.</p>`, true);

const viewPricing = () => prosePage('Pricing', 'What a consultation costs, and who sets the price.', `
  <h2>The advocate's fee</h2><p>Each advocate sets their own fee for a fixed-length session (for example, ₹1,500 for 30 minutes). You see it on their profile before you book.</p>
  <h2>LawyerUp service fee</h2><p>We add a ${state.meta.platformFeePercent}% service fee for booking, payments, reminders and support. The total is shown before you pay, and nothing is added at checkout.</p>
  <h2>Creating an account</h2><p>Free for clients and for advocates.</p>
  <h2>Payments</h2><p>Payments are processed securely by Razorpay in Indian rupees. You can pay by UPI, card or net banking. LawyerUp never sees or stores your card details.</p>`, true);

const viewContact = () => {
  prosePage('Contact us', 'Get help with a booking, payment, refund or advocate profile.', h`
    <form id="contact" class="card preview">
      <label class="field">Your email<input name="email" type="email" maxlength="254" autocomplete="email" value="${state.me?.email || ''}" required></label>
      <label class="field">Subject<input name="subject" maxlength="120" required></label>
      <label class="field">Message<textarea name="message" rows="5" maxlength="3000" required></textarea></label>
      <p class="small">Include the booking date if relevant. Leave out case details, ID numbers and payment information. Our team can help with LawyerUp but cannot give legal advice.</p>
      <button class="btn">Send message</button><div role="status"></div>
    </form>`);
  $('#contact').onsubmit = async e => {
    e.preventDefault();
    const form = e.currentTarget;
    const button = $('button',form);
    button.disabled = true;
    try {
      await api('/contact',{method:'POST',body:Object.fromEntries(new FormData(form))});
      form.innerHTML = '<p role="status">Thanks, your message is in the LawyerUp support inbox.</p>';
    } catch (err) {
      $('[role=status]',form).textContent = err.message;
      button.disabled = false;
    }
  };
};

async function loadSupport(container, before = '') {
  try {
    const {messages,more} = await api('/admin/support?before=' + before);
    container.querySelector('button')?.remove();
    container.insertAdjacentHTML('beforeend', h`${messages.map(m => raw(h`<details class="support-item">
      <summary>${m.subject} · ${fmtDateTime(m.created_at)}</summary>
      <b>${m.email}</b><p>${m.message}</p></details>`))}
      ${messages.length ? '' : 'No messages yet.'}
      ${raw(more ? '<button class="btn ghost sm">Older messages</button>' : '')}`);
    if (more) $('button',container).onclick = e => {
      e.target.disabled = true;
      loadSupport(container,messages.at(-1).id);
    };
  } catch (err) { toast(err.message,true); }
}

// ------------------------------------------------------------------ router
const MARKETING = new Set(['/', '/how-it-works', '/for-lawyers', '/about', '/help', '/privacy', '/terms', '/refunds', '/pricing', '/contact']);
const routes = [
  [/^\/sample\/\d+$/, viewSample],
  [/^\/$/, viewHome], [/^\/find$/, viewSearch], [/^\/how-it-works$/, viewHow], [/^\/for-lawyers$/, viewForLawyers],
  [/^\/about$/, viewAbout], [/^\/help$/, viewHelp], [/^\/privacy$/, viewPrivacy], [/^\/terms$/, viewTerms], [/^\/refunds$/, viewRefunds], [/^\/pricing$/, viewPricing], [/^\/contact$/, viewContact], [/^\/compare$/, viewCompare], [/^\/lawyers\/[\w-]+$/, viewLawyer], [/^\/checkout\/[\w-]+$/, viewCheckout],
  [/^\/bookings$/, viewBookings], [/^\/bookings\/[\w-]+$/, viewBooking], [/^\/profile$/, viewProfile], [/^\/login$/, viewLogin], [/^\/lawyer\/login$/, viewLawyerLogin], [/^\/lawyer\/signup$/, viewLawyerSignup], [/^\/admin\/login$/, viewAdminLogin], [/^\/forgot-password$/, viewForgotPassword], [/^\/complete-profile$/, viewCompleteProfile], [/^\/register$/, viewRegister],
  [/^\/workspace$/, () => go('#/practice')], [/^\/admin$/, viewAdmin],
  [/^\/practice$/, viewPractice], [/^\/practice\/schedule$/, viewSchedule], [/^\/practice\/appointments$/, viewAppointments],
  [/^\/practice\/clients$/, viewClients], [/^\/practice\/clients\/[\w-]+$/, viewClient], [/^\/practice\/messages$/, viewInbox],
  [/^\/practice\/earnings$/, viewEarnings], [/^\/practice\/reviews$/, viewReviews], [/^\/practice\/availability$/, viewAvailability],
  [/^\/practice\/profile$/, viewPracticeProfile],
];

history.scrollRestoration = 'manual';
async function render() {
  window.scrollTo({top:0, left:0, behavior:'instant'});
  state.timers.forEach(clearInterval); state.timers = [];
  $('#nav').classList.remove('open'); $('.menu-toggle').setAttribute('aria-expanded', 'false');
  const route = parseHash();
  const marketing = MARKETING.has(route.path);
  app.className = marketing ? 'wide' : '';
  document.body.classList.toggle('app-page', !marketing);
  document.body.classList.remove('portal-page');
  renderNav();
  if (!route.path.match(/^\/find$/)) $('.compare-tray')?.remove();
  const view = routes.find(([re]) => re.test(route.path))?.[1];
  if (!view) { app.innerHTML = '<div class="empty">Page not found. <a href="#/">Go home</a></div>'; return; }
  try { await view(route); } catch (e) {
    if (e.status === 401) { state.me = null; return go(`${loginFor(portalOfPath(route.path))}?next=${encodeURIComponent(location.hash)}`); }
    app.innerHTML = h`<div class="empty">${e.message}</div>`;
  }

}

(async function boot() {
  try {
    const [meta, me] = await Promise.all([api('/meta'), api('/auth/me')]);
    state.meta = meta; state.me = me.user;
  } catch {
    app.innerHTML = '<div class="empty">Can\'t reach the LawyerUp server. Is it running? (<span class="mono">npm run dev</span>)</div>';
    return;
  }
  renderFooter(); if (isDemo()) renderDemoChip();
  window.addEventListener('hashchange', render);
  document.addEventListener('click', (e) => { if (e.target.closest('[data-back]')) { e.preventDefault(); history.length > 1 ? history.back() : go('#/find'); } });
  render();
})();

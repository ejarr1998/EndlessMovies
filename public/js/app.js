// Kindred client. Vanilla ES modules, no build step.
import { auth, db, F, ready, call, linkGoogle, signOut } from './firebase.js';

// ---------- tiny helpers ----------
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const uidRef = () => F.doc(db, 'users', auth.currentUser.uid);
const peopleCol = () => F.collection(db, 'users', auth.currentUser.uid, 'people');
const personRef = (id) => F.doc(db, 'users', auth.currentUser.uid, 'people', id);

const MIN_FAVS = 5;
const MAX_FAVS = 20;
const PERSON_COLORS = ['#ff3d81', '#22d3ee', '#b6ff5c', '#ffb547'];
const CAT = {
  structure: { name: 'Structure', color: '#7c5cff' },
  pacing: { name: 'Pacing', color: '#ff3d81' },
  tone: { name: 'Tone', color: '#c084fc' },
  dialogue: { name: 'Dialogue', color: '#22d3ee' },
  visual: { name: 'Directing', color: '#60a5fa' },
  performance: { name: 'Performance', color: '#f472b6' },
  emotional: { name: 'Feeling', color: '#fbbf24' },
  stakes: { name: 'Stakes', color: '#fb7185' },
  lens: { name: 'Lens', color: '#b6ff5c' },
};
const MOODS = [
  ['tense', 'Edge of my seat', 'Pulse up', 'linear-gradient(135deg,#ff3d81,#7c5cff)'],
  ['smart', 'Smart & talky', 'Sharp lines', 'linear-gradient(135deg,#22d3ee,#7c5cff)'],
  ['funny', 'Funny', 'Actually laugh', 'linear-gradient(135deg,#fbbf24,#ff3d81)'],
  ['heart', 'Make me feel', 'Something that lands', 'linear-gradient(135deg,#f472b6,#fbbf24)'],
  ['mind', 'Mind-bending', 'Pay attention', 'linear-gradient(135deg,#7c5cff,#b6ff5c)'],
  ['twisty', 'Twisty', 'Didn\u2019t see it coming', 'linear-gradient(135deg,#22d3ee,#ff3d81)'],
  ['dark', 'Dark & gritty', 'Morally grey', 'linear-gradient(135deg,#334155,#7c5cff)'],
  ['fast', 'Fast-paced', 'No slow stretches', 'linear-gradient(135deg,#ff3d81,#fbbf24)'],
  ['slowburn', 'Slow burn', 'Patient payoff', 'linear-gradient(135deg,#7c5cff,#334155)'],
  ['epic', 'Big & epic', 'Spectacle', 'linear-gradient(135deg,#60a5fa,#7c5cff)'],
  ['uplifting', 'Uplifting', 'Leave buzzing', 'linear-gradient(135deg,#b6ff5c,#22d3ee)'],
  ['romantic', 'Romantic', 'Date night', 'linear-gradient(135deg,#ff3d81,#f472b6)'],
  ['scary', 'Scary', 'Lights off', 'linear-gradient(135deg,#0f172a,#ff3d81)'],
  ['cozy', 'Cozy', 'Warm and easy', 'linear-gradient(135deg,#fbbf24,#22d3ee)'],
];
const ERAS = [['80s', "'80s"], ['90s', "'90s"], ['00s', "'00s"], ['10s', "'10s"], ['20s', "'20s"]];
const DISCOVERY = [['', 'Mix'], ['popular', 'Crowd-pleasers'], ['gems', 'Hidden gems']];
const MAX_MOODS = 3;
const RUNTIMES = [[100, 'Under 100 min'], [120, 'Under 2 hrs'], [0, 'Any length']];

const state = {
  settings: {},
  people: [],
  activeId: localStorage.getItem('kindred.active') || null,
  tab: 'taste',
  recs: {}, // key -> { picks, loading, error }
  tonight: { moods: [], eras: [], discovery: '', maxRuntime: 120, who: [], useServices: true },
  together: [],
  pickerOpen: false,
  building: new Set(), // person ids whose fingerprint is being rebuilt
  discoverView: 'picks', // 'picks' | 'later'
};

// Recommendations survive a refresh: they're kept on this device until replaced.
try {
  const saved = JSON.parse(localStorage.getItem('kindred.recs') || '{}');
  for (const [k, v] of Object.entries(saved)) if (v && Array.isArray(v.picks)) state.recs[k] = { picks: v.picks.map((pk) => ({ ...pk, _seen: false })), loading: false };
} catch { /* ignore a corrupt cache */ }
function persistRecs() {
  const keep = {};
  for (const [k, v] of Object.entries(state.recs)) if (v.picks?.length) keep[k] = { picks: v.picks.map(({ _seen, _fb, ...rest }) => rest) };
  try { localStorage.setItem('kindred.recs', JSON.stringify(keep)); } catch { /* storage full: not critical */ }
}

const active = () => state.people.find((p) => p.id === state.activeId) || state.people[0] || null;
const personById = (id) => state.people.find((p) => p.id === id);

// ---------- toast + sheet ----------
function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), ms);
}

function openSheet(html, onMount) {
  const sheet = $('#sheet');
  $('#sheet-body').innerHTML = html;
  sheet.hidden = false;
  requestAnimationFrame(() => sheet.classList.add('open'));
  onMount && onMount($('#sheet-body'));
}
function closeSheet() {
  const sheet = $('#sheet');
  sheet.classList.remove('open');
  setTimeout(() => { sheet.hidden = true; $('#sheet-body').innerHTML = ''; }, 220);
}
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet' || e.target.closest('[data-close]')) closeSheet(); });

function friendlyError(e) {
  const msg = e?.message || String(e);
  if (/unauthenticated/i.test(msg)) return 'Signing you in, try again in a second.';
  if (/resource-exhausted|Daily limit/i.test(msg)) return 'Daily limit reached. Try again tomorrow.';
  return msg.replace(/^FirebaseError:\s*/, '');
}

// ---------- data ----------
async function addPerson(name) {
  const color = PERSON_COLORS[state.people.length % PERSON_COLORS.length];
  const ref = await F.addDoc(peopleCol(), { name: name.trim().slice(0, 30), color, favorites: [], feedback: {}, removedTraits: [], createdAt: Date.now() });
  setActive(ref.id);
  return ref.id;
}

function setActive(id) {
  state.activeId = id;
  localStorage.setItem('kindred.active', id);
  render();
}

async function toggleFavorite(person, movie) {
  const has = person.favorites.some((f) => f.id === movie.id);
  let favorites;
  if (has) favorites = person.favorites.filter((f) => f.id !== movie.id);
  else {
    if (person.favorites.length >= MAX_FAVS) { toast(`Up to ${MAX_FAVS} favorites. Remove one first.`); return; }
    favorites = [...person.favorites, { id: movie.id, title: movie.title, year: movie.year, poster: movie.poster, note: '' }];
    // Warm the shared analysis cache while the user keeps picking, so the fingerprint is fast.
    call('analyze', { id: movie.id }).catch(() => {});
  }
  person.favorites = favorites; // optimistic
  render();
  await F.updateDoc(personRef(person.id), { favorites });
}

async function setNote(person, movieId, note) {
  const favorites = person.favorites.map((f) => (f.id === movieId ? { ...f, note: note.slice(0, 200) } : f));
  await F.updateDoc(personRef(person.id), { favorites });
}

async function rebuildFingerprint(person, quiet = false) {
  if (state.building.has(person.id)) return;
  state.building.add(person.id);
  render();
  try {
    const { fingerprint } = await call('fingerprint', { personId: person.id });
    // The function result lands before the Firestore listener catches up; apply it now so
    // nothing sees a missing fingerprint and starts a second build.
    const live = personById(person.id) || person;
    live.fingerprint = fingerprint;
    live.fingerprintHash = live.favorites.map((f) => f.id).sort((a, b) => a - b).join(',');
    for (const k of Object.keys(state.recs)) if (k.includes(person.id)) delete state.recs[k];
    if (!quiet) toast('Fingerprint updated');
    else toast(`${person.name}'s fingerprint just got sharper`);
  } catch (e) {
    toast(friendlyError(e), 4000);
  } finally {
    state.building.delete(person.id);
    render();
  }
}

async function giveFeedback(personIds, pick, v) {
  const m = pick.movie;
  for (const pid of personIds) {
    const p = personById(pid);
    if (!p) continue;
    const cur = p.feedback?.[m.id]?.v;
    const next = cur === v ? F.deleteField() : { v, title: m.title, year: m.year, poster: m.poster, at: Date.now() };
    await F.updateDoc(personRef(pid), { [`feedback.${m.id}`]: next });
  }
  pick._fb = pick._fb === v ? 0 : v;
  render();
  if (v !== 0) maybeRefine(personIds);
}

// Every 3 new ratings, quietly re-fingerprint so thumbs actually reshape taste.
function maybeRefine(personIds) {
  for (const pid of personIds) {
    const p = personById(pid);
    if (!p || !p.fingerprint || state.building.has(p.id)) continue;
    const n = Object.keys(p.feedback || {}).length + 1;
    if (n - (p.fingerprintFeedbackCount || 0) >= 3) rebuildFingerprint(p, true);
  }
}

// ---------- watch later ----------
const isSaved = (pid, id) => !!personById(pid)?.watchlist?.[id];

function watchEntry(m, pick = {}) {
  return {
    id: m.id, title: m.title, year: m.year ?? null, poster: m.poster ?? null, runtime: m.runtime ?? null,
    why: pick.why || '', matched: pick.matched || [], cast: (m.cast || []).slice(0, 3),
    director: m.directors?.[0] || null, ratings: m.ratings || null, addedAt: Date.now(),
  };
}

/** Save to (or remove from) Watch Later for everyone the pick was made for. */
async function toggleSaved(personIds, m, pick) {
  const saved = personIds.every((pid) => isSaved(pid, m.id));
  for (const pid of personIds) {
    const p = personById(pid);
    if (!p) continue;
    p.watchlist = { ...(p.watchlist || {}) };
    if (saved) delete p.watchlist[m.id]; else p.watchlist[m.id] = watchEntry(m, pick);
    await F.updateDoc(personRef(pid), { [`watchlist.${m.id}`]: saved ? F.deleteField() : watchEntry(m, pick) });
  }
  toast(saved ? 'Removed from Watch Later' : personIds.length > 1 ? 'Saved to Watch Later for both of you' : 'Saved to Watch Later');
  render();
}

async function loadRecs(key, params, more = false) {
  const cur = state.recs[key] || { picks: [] };
  state.recs[key] = { ...cur, loading: true, error: null };
  render();
  try {
    const exclude = more ? cur.picks.map((p) => p.movie.id) : [];
    const excludeTitles = more ? cur.picks.map((p) => `${p.movie.title} (${p.movie.year})`) : [];
    const res = await call('recommend', { ...params, exclude, excludeTitles });
    state.recs[key] = { picks: more ? [...cur.picks, ...res.picks] : res.picks, loading: false, people: res.people };
    persistRecs();
  } catch (e) {
    state.recs[key] = { ...cur, loading: false, error: friendlyError(e) };
  }
  render();
}

// ---------- rendering ----------
const TABS = ['taste', 'discover', 'tonight', 'together'];
const pickerMode = (p) => p && state.tab === 'taste' && (p.favorites.length < MIN_FAVS || state.pickerOpen);

/** Switch tabs with a View Transition where the browser supports it. */
function go(tab) {
  if (tab === state.tab && !state.pickerOpen) return;
  state.tab = tab;
  state.pickerOpen = false;
  history.replaceState(null, '', `#${tab}`);
  transition(() => { render(); window.scrollTo({ top: 0 }); });
}
function transition(fn) {
  if (document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) document.startViewTransition(fn);
  else fn();
}

function render() {
  renderPeopleBar();
  const idx = TABS.indexOf(state.tab);
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
  $('.nav .pill').style.transform = `translateX(${idx * 100}%)`;
  const view = $('#view');
  if (!state.people.length) { view.innerHTML = viewWelcome(); bindWelcome(view); return; }
  const p = active();
  // Stay in the picker until the user taps the button, even after passing the minimum.
  if (pickerMode(p)) state.pickerOpen = true;
  // The picker updates in place so poster animations and scroll position survive each tap.
  if (pickerMode(p) && view.dataset.picker === p.id) { refreshPicker(view, p); return; }
  view.dataset.picker = '';
  if (state.tab === 'taste') {
    if (pickerMode(p)) { view.innerHTML = viewPicker(p); view.dataset.picker = p.id; bindPicker(view, p); }
    else { view.innerHTML = viewTaste(p); bindTaste(view, p); }
  }
  if (state.tab === 'discover') { view.innerHTML = viewDiscover(p); bindDiscover(view, p); }
  if (state.tab === 'tonight') { view.innerHTML = viewTonight(); bindTonight(view); }
  if (state.tab === 'together') { view.innerHTML = viewTogether(); bindTogether(view); }
}

function renderPeopleBar() {
  const bar = $('#people');
  const p = active();
  bar.innerHTML = state.people.map((x) => `
    <button class="chip person ${p && x.id === p.id ? 'on' : ''}" data-person="${x.id}" style="--c:${x.color}">
      <span class="dot"></span>${esc(x.name)}
    </button>`).join('') + (state.people.length ? `<button class="chip ghost" data-add-person aria-label="Add a person">+</button>` : '');
  bar.onclick = (e) => {
    const b = e.target.closest('[data-person]');
    if (b && b.dataset.person !== state.activeId) { state.pickerOpen = false; transition(() => setActive(b.dataset.person)); }
    if (e.target.closest('[data-add-person]')) promptAddPerson();
  };
}

function promptAddPerson() {
  openSheet(`
    <h2 class="sheet-title">Who else watches?</h2>
    <p class="muted">Add a partner, friend or roommate. Everyone gets their own taste fingerprint, and Together blends them.</p>
    <form class="row gap" id="add-form"><input id="add-name" placeholder="Name" maxlength="30" autocomplete="off" required><button class="btn">Add</button></form>`,
  (root) => {
    $('#add-name', root).focus();
    $('#add-form', root).onsubmit = async (e) => { e.preventDefault(); closeSheet(); state.tab = 'taste'; await addPerson($('#add-name', root).value); };
  });
}

// Welcome
function viewWelcome() {
  return `
  <section class="hero reveal">
    <div class="orbs" aria-hidden="true"><span></span><span></span></div>
    <h1>Movies matched on <em>why</em> you love them.</h1>
    <p class="lede">Loved <b>Draft Day</b>? Other apps hand you more football. Kindred sees a one-day, ticking-clock, big-decision story and finds <b>Margin Call</b>, <b>Argo</b> and <b>The Social Network</b>.</p>
    <form id="welcome-form" class="stack">
      <label class="label" for="w-name">What should we call you?</label>
      <input id="w-name" placeholder="Your first name" maxlength="30" autocomplete="given-name" required>
      <button class="btn big">Pick your favorites</button>
    </form>
  </section>`;
}
function bindWelcome(root) {
  $('#welcome-form', root).onsubmit = async (e) => { e.preventDefault(); await addPerson($('#w-name', root).value); };
}

// Picker: tap 5 to 20 favorites
function stripHTML(p) {
  return p.favorites.map((f) => `<button class="mini" data-unfav="${f.id}" title="Remove ${esc(f.title)}">${f.poster ? `<img src="${f.poster}" alt="">` : `<span>${esc(f.title)}</span>`}<i>×</i></button>`).join('');
}
function ctaLabel(p) {
  const n = p.favorites.length;
  if (n < MIN_FAVS) return `Pick ${MIN_FAVS - n} more`;
  return p.fingerprint && state.pickerOpen ? 'Done, update my style' : 'Decode my taste';
}
function viewPicker(p) {
  const n = p.favorites.length;
  return `
  <section class="picker">
    <header class="section-head reveal">
      <h1>${n < MIN_FAVS && !p.fingerprint ? `${esc(p.name)}, tap movies you <em>love</em>` : 'Tune your <em>favorites</em>'}</h1>
      <p class="muted">Pick ${MIN_FAVS} to ${MAX_FAVS}. Mix it up: Kindred looks for what they share underneath the genre.</p>
    </header>
    <div class="search">
      <input id="q" type="search" placeholder="Search any movie" autocomplete="off" enterkeyhint="search">
      <div id="ac" class="ac" hidden></div>
    </div>
    <div class="fav-strip" id="strip">${stripHTML(p)}</div>
    <div id="grid" class="poster-grid"><div class="loading-row">Loading posters…</div></div>
    <button id="more-posters" class="btn ghost wide" hidden>Load more</button>
    <div class="cta-bar">
      <div class="ring" id="ring" style="--p:${Math.min(100, (n / MAX_FAVS) * 100)}"><b>${n}</b><small>/${MAX_FAVS}</small></div>
      <button id="build" class="btn big" ${n < MIN_FAVS ? 'disabled' : ''}>${ctaLabel(p)}</button>
    </div>
  </section>`;
}
function refreshPicker(root, p) {
  const n = p.favorites.length;
  const strip = $('#strip', root);
  const have = new Set([...strip.querySelectorAll('[data-unfav]')].map((b) => Number(b.dataset.unfav)));
  const want = new Set(p.favorites.map((f) => f.id));
  if (have.size !== want.size || [...want].some((id) => !have.has(id))) { strip.innerHTML = stripHTML(p); strip.scrollLeft = strip.scrollWidth; }
  const ring = $('#ring', root);
  ring.style.setProperty('--p', Math.min(100, (n / MAX_FAVS) * 100));
  ring.querySelector('b').textContent = n;
  const build = $('#build', root);
  build.disabled = n < MIN_FAVS;
  build.textContent = ctaLabel(p);
  root.querySelectorAll('.poster[data-id]').forEach((el) => el.classList.toggle('on', want.has(Number(el.dataset.id))));
}

const starterCache = { page: 0, items: [] };
async function loadStarters(grid, p, next = false) {
  if (next || !starterCache.items.length) {
    starterCache.page += 1;
    const res = await call('starter', { page: starterCache.page });
    const known = new Set(starterCache.items.map((m) => m.id));
    starterCache.items.push(...res.results.filter((m) => !known.has(m.id)));
  }
  paintGrid(grid, p);
}
/** Appends only posters not yet on screen, with a staggered entrance. */
function paintGrid(grid, p) {
  if (grid.querySelector('.loading-row')) grid.innerHTML = '';
  const shown = grid.querySelectorAll('.poster').length;
  const favIds = new Set(p.favorites.map((f) => f.id));
  grid.insertAdjacentHTML('beforeend', starterCache.items.slice(shown).map((m, i) => `
    <button class="poster ${favIds.has(m.id) ? 'on' : ''}" data-id="${m.id}" data-movie='${esc(JSON.stringify(m))}' style="animation-delay:${Math.min(i, 24) * 25}ms">
      <img loading="lazy" src="${m.poster}" alt="${esc(m.title)}">
      <span class="check" aria-hidden="true">✓</span>
      <span class="cap">${esc(m.title)} <small>${m.year ?? ''}</small></span>
    </button>`).join(''));
}

/** Ripple from the tap point, then fly a copy of the poster into the favorites strip. */
function selectFx(card, e) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const r = card.getBoundingClientRect();
  const rip = document.createElement('span');
  rip.className = 'ripple';
  rip.style.left = `${(e.clientX || r.left + r.width / 2) - r.left}px`;
  rip.style.top = `${(e.clientY || r.top + r.height / 2) - r.top}px`;
  card.appendChild(rip);
  setTimeout(() => rip.remove(), 650);
  const strip = $('#strip');
  const img = card.querySelector('img');
  if (!strip || !img) return;
  const s = strip.getBoundingClientRect();
  const fly = img.cloneNode();
  fly.className = 'flyer';
  Object.assign(fly.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  document.body.appendChild(fly);
  const tx = Math.min(s.right - 50, s.left + strip.scrollWidth) - r.left;
  const ty = s.top + 6 - r.top;
  fly.animate([
    { transform: 'translate(0,0) scale(1)', opacity: 1 },
    { transform: `translate(${tx * 0.6}px, ${ty * 0.6 - 40}px) scale(.6)`, opacity: 1, offset: 0.6 },
    { transform: `translate(${tx}px, ${ty}px) scale(${50 / r.width})`, opacity: 0.2 },
  ], { duration: 650, easing: 'cubic-bezier(.2,.9,.25,1)' }).onfinish = () => fly.remove();
}

function bindTaste(root, p) {
  root.onclick = async (e) => {
    const t = e.target;
    if (t.closest('#add-favs')) { state.pickerOpen = true; transition(render); }
    if (t.closest('#rebuild')) rebuildFingerprint(p);
    if (t.closest('#to-discover')) go('discover');
    const fav = t.closest('[data-fav]');
    if (fav) openMovieSheet(p, Number(fav.dataset.fav));
    const trait = t.closest('[data-trait]');
    if (trait) openTraitSheet(p, Number(trait.dataset.trait));
    if (t.closest('#add-trait')) openAddTraitSheet(p);
  };
  if (!p.fingerprint && !state.building.has(p.id)) rebuildFingerprint(p);
}

function bindPicker(root, p) {
  const grid = $('#grid', root);
  if (starterCache.items.length) paintGrid(grid, p);
  loadStarters(grid, p).then(() => { const m = $('#more-posters', root); if (m) m.hidden = false; }).catch((e) => { grid.innerHTML = `<p class="error">${esc(friendlyError(e))}</p>`; });

  // Spotlight that follows the pointer across posters.
  grid.addEventListener('pointermove', (e) => {
    const card = e.target.closest('.poster');
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
    card.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
  });

  root.onclick = async (e) => {
    const card = e.target.closest('[data-movie]');
    if (card) {
      const m = JSON.parse(card.dataset.movie);
      const me = active();
      const adding = !me.favorites.some((f) => f.id === m.id);
      if (adding && me.favorites.length < MAX_FAVS && card.classList.contains('poster')) selectFx(card, e);
      await toggleFavorite(me, m);
    }
    const un = e.target.closest('[data-unfav]');
    if (un) await toggleFavorite(active(), { id: Number(un.dataset.unfav) });
    if (e.target.closest('#more-posters')) loadStarters(grid, active(), true);
    if (e.target.closest('#build')) {
      const me = active();
      state.pickerOpen = false;
      const stale = !me.fingerprint || me.fingerprintHash !== me.favorites.map((f) => f.id).sort((a, b) => a - b).join(',');
      if (stale) rebuildFingerprint(me);
      $('#view').dataset.picker = '';
      transition(render);
    }
  };

  const q = $('#q', root), ac = $('#ac', root);
  const search = debounce(async () => {
    const term = q.value.trim();
    if (term.length < 2) { ac.hidden = true; return; }
    try {
      const { results } = await call('search', { q: term });
      if (q.value.trim() !== term) return;
      const favIds = new Set(p.favorites.map((f) => f.id));
      ac.innerHTML = results.length ? results.map((m) => `
        <button class="ac-row" data-movie='${esc(JSON.stringify(m))}'>
          ${m.poster ? `<img src="${m.poster}" alt="">` : '<span class="noimg"></span>'}
          <span><b>${esc(m.title)}</b> <small>${m.year ?? ''}</small></span>
          <span class="add">${favIds.has(m.id) ? '✓' : '+'}</span>
        </button>`).join('') : '<div class="muted pad">No matches</div>';
      ac.hidden = false;
    } catch (err) { toast(friendlyError(err)); }
  }, 220);
  q.addEventListener('input', search);
  ac.addEventListener('click', () => { q.value = ''; ac.hidden = true; });
}

// Taste fingerprint view
function traitChip(t, i, editable = true) {
  const c = CAT[t.category] || CAT.tone;
  const w = t.weight || 1;
  return `<button class="trait ${t.pinned ? 'pinned' : ''}" ${editable ? `data-trait="${i}"` : 'tabindex="-1"'} style="--c:${c.color};animation-delay:${Math.min(i, 12) * 40}ms">
    <span class="cat">${c.name}${t.pinned ? ' · pinned' : ''}</span>${esc(t.label)}
    <span class="w" aria-label="weight ${w} of 3">${[1, 2, 3].map((k) => `<i class="${k <= w ? 'on' : ''}"></i>`).join('')}</span></button>`;
}

/** Radar chart of trait weight per craft category; several series overlay for blends. */
function radar(series) {
  const keys = Object.keys(CAT);
  const n = keys.length, cx = 160, cy = 150, R = 105;
  const pt = (i, f) => {
    const a = (Math.PI * 2 * i) / n - Math.PI / 2;
    return [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f];
  };
  const webs = [0.33, 0.66, 1].map((f) => `<polygon class="web" points="${keys.map((_, i) => pt(i, f).join(',')).join(' ')}"/>`).join('');
  const axes = keys.map((_, i) => { const [x, y] = pt(i, 1); return `<line class="axis" x1="${cx}" y1="${cy}" x2="${x}" y2="${y}"/>`; }).join('');
  const labels = keys.map((k, i) => {
    const [x, y] = pt(i, 1.2);
    return `<text x="${x}" y="${y}" text-anchor="${Math.abs(x - cx) < 8 ? 'middle' : x > cx ? 'start' : 'end'}" dominant-baseline="middle">${CAT[k].name}</text>`;
  }).join('');
  const shapes = series.map((s, si) => {
    const totals = keys.map((k) => s.traits.filter((t) => t.category === k).reduce((sum, t) => sum + (t.weight || 1), 0));
    const max = Math.max(3, ...totals);
    const pts = totals.map((v, i) => pt(i, Math.max(0.1, v / max)));
    return `<g style="color:${s.color}"><polygon class="shape ${si ? 'b' : ''}" points="${pts.map((q) => q.join(',')).join(' ')}" fill="${s.color}" stroke="${s.color}"/>
      ${pts.map(([x, y], i) => (totals[i] ? `<circle class="pt" cx="${x}" cy="${y}" r="3.5" fill="${s.color}"/>` : '')).join('')}</g>`;
  }).join('');
  return `<svg class="radar" viewBox="-10 0 340 300" role="img" aria-label="Taste shape by category">${webs}${axes}${shapes}${labels}</svg>`;
}

function viewTaste(p) {
  const fp = p.fingerprint;
  const building = state.building.has(p.id) || !fp;
  return `
  <section class="taste reveal">
    <article class="fp-card" style="--pc:${p.color}">
      <div class="eyebrow">${esc(p.name)} · taste fingerprint</div>
      ${building && !fp ? `<div class="analyzing"><div class="scan"></div><p>Decoding ${p.favorites.length} favorites into pacing, structure, tone and dialogue…<small class="steps">The first run takes about a minute. Every movie is analyzed once, then cached.</small></p></div>` : `
        <div class="fp-top">
          <div><h1 class="fp-headline">${esc(fp.headline)}</h1><p class="fp-summary">${esc(fp.summary)}</p></div>
          ${radar([{ traits: fp.traits, color: p.color }])}
        </div>
        <div class="label">Your traits</div>
        <div class="traits">${fp.traits.map((t, i) => traitChip(t, i)).join('')}<button class="trait add" id="add-trait">+ Add a trait</button></div>
        ${fp.coincidences?.length ? `<p class="ignore"><b>Not what it's about:</b> ${fp.coincidences.map((x) => `<s>${esc(x)}</s>`).join(' · ')}</p>` : ''}
        ${fp.avoid?.length ? `<p class="ignore"><b>Steering away from:</b> ${fp.avoid.map(esc).join(' · ')}</p>` : ''}
        <p class="hint">Tap a trait to pin, reweight or remove it.</p>`}
    </article>
    <div class="row gap">
      <button class="btn big flex" id="to-discover" ${!fp ? 'disabled' : ''}>See my picks</button>
      <button class="btn ghost" id="rebuild" ${building ? 'disabled' : ''}>${building && fp ? 'Updating…' : 'Rebuild'}</button>
    </div>
    <header class="section-head small"><h2>Favorites <span class="muted">${p.favorites.length}/${MAX_FAVS}</span></h2><button class="link" id="add-favs">Edit</button></header>
    <p class="muted small">Tap a poster for its trait breakdown, and tell Kindred what you loved about it.</p>
    <div class="fav-grid">${p.favorites.map((f, i) => `
      <button class="fav" data-fav="${f.id}" style="animation-delay:${Math.min(i, 20) * 30}ms">
        ${f.poster ? `<img src="${f.poster}" alt="${esc(f.title)}">` : `<span class="noimg">${esc(f.title)}</span>`}
        ${f.note ? '<span class="note-dot" title="You added a note">✎</span>' : ''}
      </button>`).join('')}
    </div>
  </section>`;
}

function openTraitSheet(p, i) {
  const t = p.fingerprint.traits[i];
  const c = CAT[t.category] || CAT.tone;
  openSheet(`
    <div class="eyebrow" style="color:${c.color}">${c.name}</div>
    <h2 class="sheet-title">${esc(t.label)}</h2>
    <p>${esc(t.detail)}</p>
    ${t.evidence?.length ? `<p class="muted small">Seen in: ${t.evidence.map(esc).join(', ')}</p>` : ''}
    <div class="label">How much does this matter?</div>
    <div class="seg" id="weight">${[1, 2, 3].map((w) => `<button class="${(t.weight || 1) === w ? 'on' : ''}" data-w="${w}">${['A lean', 'Strong', 'Core'][w - 1]}</button>`).join('')}</div>
    <div class="row gap top">
      <button class="btn flex" id="pin">${t.pinned ? 'Unpin' : 'Pin (always keep)'}</button>
      <button class="btn danger" id="remove">Remove</button>
    </div>`, (root) => {
    const save = async (traits, extra = {}) => {
      await F.updateDoc(personRef(p.id), { 'fingerprint.traits': traits, ...extra });
      for (const k of Object.keys(state.recs)) if (k.includes(p.id)) delete state.recs[k];
      closeSheet();
    };
    root.querySelectorAll('[data-w]').forEach((b) => { b.onclick = () => save(p.fingerprint.traits.map((x, j) => (j === i ? { ...x, weight: Number(b.dataset.w), pinned: true } : x))); });
    $('#pin', root).onclick = () => save(p.fingerprint.traits.map((x, j) => (j === i ? { ...x, pinned: !x.pinned } : x)));
    $('#remove', root).onclick = () => save(p.fingerprint.traits.filter((_, j) => j !== i), { removedTraits: F.arrayUnion(t.label) });
  });
}

function openAddTraitSheet(p) {
  openSheet(`
    <h2 class="sheet-title">Add something you love</h2>
    <p class="muted">Describe a quality, not a genre. "Whip-smart banter", "one location", "slow-burn dread".</p>
    <form id="tf" class="stack">
      <input id="tl" placeholder="e.g. Competent people under pressure" maxlength="60" required>
      <div class="seg" id="tc">${Object.entries(CAT).map(([k, v], i) => `<button type="button" data-c="${k}" class="${i === 0 ? 'on' : ''}">${v.name}</button>`).join('')}</div>
      <button class="btn big">Add and pin</button>
    </form>`, (root) => {
    let cat = 'structure';
    root.querySelectorAll('[data-c]').forEach((b) => { b.onclick = () => { root.querySelectorAll('[data-c]').forEach((x) => x.classList.remove('on')); b.classList.add('on'); cat = b.dataset.c; }; });
    $('#tf', root).onsubmit = async (e) => {
      e.preventDefault();
      const label = $('#tl', root).value.trim();
      const trait = { category: cat, label, detail: 'You added this yourself.', weight: 3, evidence: [], pinned: true };
      await F.updateDoc(personRef(p.id), { 'fingerprint.traits': [trait, ...p.fingerprint.traits], removedTraits: F.arrayRemove(label) });
      for (const k of Object.keys(state.recs)) if (k.includes(p.id)) delete state.recs[k];
      closeSheet();
    };
  });
}

async function openMovieSheet(p, id) {
  const f = p.favorites.find((x) => x.id === id);
  openSheet(`
    <div class="movie-head">
      ${f.poster ? `<img src="${f.poster}" alt="">` : ''}
      <div><h2 class="sheet-title">${esc(f.title)}</h2><div class="muted">${f.year ?? ''}</div></div>
    </div>
    <label class="label" for="note">What did you love about it? <span class="muted">(optional, but it sharpens everything)</span></label>
    <textarea id="note" rows="2" maxlength="200" placeholder="e.g. the whole movie is one frantic day of phone calls">${esc(f.note)}</textarea>
    <div id="breakdown"><div class="analyzing small"><div class="scan"></div><p>Breaking it down…</p></div></div>
    <div class="row gap top"><button class="btn flex" data-close>Done</button><button class="btn danger" id="unfav">Remove</button></div>`,
  async (root) => {
    const note = $('#note', root);
    note.addEventListener('change', () => setNote(p, id, note.value));
    note.addEventListener('blur', () => setNote(p, id, note.value));
    $('#unfav', root).onclick = async () => { closeSheet(); await toggleFavorite(p, f); };
    try {
      const { analysis: a, detail: d } = await call('analyze', { id });
      const box = $('#breakdown', root);
      if (!box) return;
      box.innerHTML = `
        <p class="appeal">${esc(a.appeal)}</p>
        <div class="meters">${[['Energy', a.energy], ['Intensity', a.intensity], ['Humor', a.humor], ['Darkness', a.darkness], ['Complexity', a.complexity]].map(([k, v]) => `<div><span>${k}</span><i style="--v:${v}"></i></div>`).join('')}</div>
        <ul class="breakdown">${a.traits.map((t) => { const c = CAT[t.category] || CAT.tone; return `<li style="--c:${c.color}"><span class="cat">${c.name}</span><b>${esc(t.label)}</b><p>${esc(t.detail)}</p></li>`; }).join('')}</ul>
        ${a.surface?.length ? `<p class="ignore"><b>Surface labels we ignore:</b> ${a.surface.map(esc).join(' · ')}</p>` : ''}
        <p class="muted small">${esc(d.directors.join(', '))}${d.runtime ? ` · ${d.runtime} min` : ''}</p>`;
    } catch (e) {
      const box = $('#breakdown', root);
      if (box) box.innerHTML = `<p class="error">${esc(friendlyError(e))}</p>`;
    }
  });
}

// Recommendation cards (shared by Discover, Tonight, Together)
function scores(m, match) {
  const r = m.ratings || {};
  return `<div class="scores">
    ${match ? `<span class="pill match-pill">${match}% match</span>` : ''}
    ${r.rt != null ? `<span class="pill rt ${r.rt >= 60 ? 'fresh' : 'rotten'}" title="Rotten Tomatoes">🍅 ${r.rt}%</span>` : ''}
    ${r.imdb != null ? `<span class="pill imdb" title="IMDb">IMDb ${r.imdb.toFixed(1)}</span>` : ''}
  </div>`;
}

function recCard(pick, i, personIds) {
  const m = pick.movie;
  const fbState = pick._fb ?? (personById(personIds[0])?.feedback?.[m.id]?.v || 0);
  const saved = personIds.every((pid) => isSaved(pid, m.id));
  const fresh = !pick._seen;
  pick._seen = true; // animate each card in once, not on every re-render
  const meta = [m.year, m.runtime ? `${m.runtime} min` : '', m.genres.slice(0, 2).join(' / ')].filter(Boolean).map(esc).join(' · ');
  return `
  <article class="rec ${fresh ? '' : 'seen'}" style="animation-delay:${Math.min(i % 10, 8) * 60}ms">
    <div class="rec-hero">
      ${m.backdrop || m.poster ? `<div class="bg" style="background-image:url('${m.backdrop || m.poster}')"></div>` : ''}
      ${m.poster ? `<img class="rec-poster" loading="lazy" src="${m.poster}" alt="${esc(m.title)}">` : ''}
      <div class="rec-head">
        <h3>${esc(m.title)}</h3>
        <div class="meta">${meta}</div>
        ${scores(m, pick.match)}
      </div>
    </div>
    <p class="why">${esc(pick.why)}</p>
    ${pick.for_each?.length ? `<ul class="for-each">${pick.for_each.map((x) => { const pp = state.people.find((q) => q.name === x.person); return `<li style="--c:${pp?.color || '#aaa'}"><b>${esc(x.person)}:</b> ${esc(x.reason)}</li>`; }).join('')}</ul>` : ''}
    <p class="cast">${m.cast?.length ? `<span>Starring</span> ${m.cast.slice(0, 3).map(esc).join(', ')}` : ''}${m.directors?.[0] ? `${m.cast?.length ? '<i></i>' : ''}<span>Dir.</span> ${esc(m.directors[0])}` : ''}</p>
    <div class="matched">${pick.matched.map((t) => `<span>${esc(t)}</span>`).join('')}</div>
    <div class="fb" data-pick="${i}">
      <button class="save ${saved ? 'on' : ''}" data-save>${saved ? '✓ Saved' : '+ Watch later'}</button>
      <button class="${fbState > 0 ? 'on' : ''}" data-v="1" aria-label="More like this">👍</button>
      <button class="${fbState < 0 ? 'on' : ''}" data-v="-1" aria-label="Not for me">👎</button>
      <button class="${fbState === 2 ? 'on' : ''}" data-v="2" aria-label="Seen it and loved it">Seen it ♥</button>
    </div>
  </article>`;
}

function recList(key, params, emptyText) {
  const r = state.recs[key];
  if (!r) return `<div class="empty">${emptyText}</div>`;
  const ids = params.personIds;
  return `
    ${r.error ? `<p class="error">${esc(r.error)}</p>` : ''}
    <div class="recs">${r.picks.map((pk, i) => recCard(pk, i, ids)).join('')}</div>
    ${r.loading ? `<div class="analyzing"><div class="scan"></div><p>Scanning every genre for your kind of movie…<small class="steps">Matching craft traits, then verifying each pick and where it streams.</small></p></div>${r.picks.length ? '' : '<div class="recs"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>'}` : r.picks.length ? '<button class="btn ghost wide" data-more>More picks</button>' : ''}`;
}

let currentRecs = null; // { key, params }
function bindRecs(root) {
  root.onclick = async (e) => {
    if (e.target.closest('[data-more]') && currentRecs) loadRecs(currentRecs.key, currentRecs.params, true);
    if (e.target.closest('[data-go]') && currentRecs) loadRecs(currentRecs.key, currentRecs.params);
    const saveBtn = e.target.closest('[data-save]');
    if (saveBtn && currentRecs) {
      const pick = state.recs[currentRecs.key].picks[Number(saveBtn.parentElement.dataset.pick)];
      await toggleSaved(currentRecs.params.personIds, pick.movie, pick);
      return;
    }
    const fbBtn = e.target.closest('.fb button');
    if (fbBtn && currentRecs) {
      const pick = state.recs[currentRecs.key].picks[Number(fbBtn.parentElement.dataset.pick)];
      const v = Number(fbBtn.dataset.v);
      if (v === 2) await addSeenFavorite(currentRecs.params.personIds, pick);
      else await giveFeedback(currentRecs.params.personIds, pick, v);
    }
    if (e.target.closest('#to-settings')) openSettings();
  };
}

function bindDiscover(root, p) {
  bindRecs(root);
  const base = root.onclick;
  root.onclick = async (e) => {
    const dv = e.target.closest('[data-dv]');
    if (dv) { state.discoverView = dv.dataset.dv; transition(render); return; }
    const un = e.target.closest('[data-unsave]');
    if (un) { const w = p.watchlist[un.dataset.unsave]; await toggleSaved([p.id], w); return; }
    const wd = e.target.closest('[data-watched]');
    if (wd) {
      const w = p.watchlist[wd.dataset.watched];
      if (!p.favorites.some((f) => f.id === w.id) && p.favorites.length < MAX_FAVS) await toggleFavorite(p, w);
      await F.updateDoc(personRef(p.id), { [`watchlist.${w.id}`]: F.deleteField() });
      delete p.watchlist[w.id];
      toast('Added to favorites. Your fingerprint will learn from it.');
      render();
      return;
    }
    const sl = e.target.closest('[data-save-liked]');
    if (sl) {
      const f = p.feedback[sl.dataset.saveLiked];
      await toggleSaved([p.id], { id: Number(sl.dataset.saveLiked), title: f.title, year: f.year, poster: f.poster });
      return;
    }
    base(e);
  };
}

async function addSeenFavorite(personIds, pick) {
  const m = pick.movie;
  for (const pid of personIds) {
    const p = personById(pid);
    if (p && !p.favorites.some((f) => f.id === m.id) && p.favorites.length < MAX_FAVS) await toggleFavorite(p, m);
  }
  pick._fb = 2;
  toast('Added to favorites. Your fingerprint will update.');
  render();
}

function viewDiscover(p) {
  const key = `discover:${p.id}`;
  currentRecs = { key, params: { personIds: [p.id] } };
  const saved = Object.values(p.watchlist || {}).sort((a, b) => b.addedAt - a.addedAt);
  const later = state.discoverView === 'later';
  if (!later && !state.recs[key] && p.fingerprint && p.favorites.length >= MIN_FAVS) loadRecs(key, currentRecs.params);
  return `
  <section>
    <header class="section-head reveal"><h1>${later ? `<em>Watch later</em>` : `Picked for <em>${esc(p.name)}</em>`}</h1>
    <p class="muted">${later ? 'Everything you saved, with why it was picked.' : p.fingerprint ? esc(p.fingerprint.headline) : 'Add favorites on the Taste tab first.'}</p></header>
    <div class="seg dv" id="dv">
      <button class="${later ? '' : 'on'}" data-dv="picks">For you</button>
      <button class="${later ? 'on' : ''}" data-dv="later">Watch later${saved.length ? ` <span class="count">${saved.length}</span>` : ''}</button>
    </div>
    ${later ? viewLater(p, saved) : p.favorites.length < MIN_FAVS ? `<div class="empty">Pick ${MIN_FAVS} favorites on the <b>Taste</b> tab and your picks show up here.</div>` : recList(key, currentRecs.params, '')}
  </section>`;
}

function viewLater(p, saved) {
  const liked = Object.entries(p.feedback || {})
    .filter(([id, f]) => f.v > 0 && !p.watchlist?.[id])
    .map(([id, f]) => ({ id: Number(id), ...f }));
  const card = (w, i) => `
    <article class="later" style="animation-delay:${Math.min(i, 10) * 45}ms">
      ${w.poster ? `<img src="${w.poster}" alt="${esc(w.title)}">` : '<span class="noimg"></span>'}
      <div class="later-body">
        <h3>${esc(w.title)} <small>${w.year ?? ''}${w.runtime ? ` · ${w.runtime} min` : ''}</small></h3>
        ${scores({ ratings: w.ratings })}
        ${w.why ? `<p class="why">${esc(w.why)}</p>` : ''}
        ${w.cast?.length ? `<p class="cast"><span>Starring</span> ${w.cast.map(esc).join(', ')}</p>` : ''}
        <div class="fb">
          <button data-watched="${w.id}">Watched, loved it</button>
          <button data-unsave="${w.id}" aria-label="Remove">Remove</button>
        </div>
      </div>
    </article>`;
  return `
    ${saved.length ? `<div class="later-list">${saved.map(card).join('')}</div>`
      : `<div class="empty">Nothing saved yet. Tap <b>+ Watch later</b> on any pick.</div>`}
    ${liked.length ? `<div class="label">You gave these a 👍</div>
      <div class="liked-row">${liked.map((f) => `
        <button class="liked" data-save-liked="${f.id}">
          ${f.poster ? `<img src="${f.poster}" alt="">` : ''}<span>${esc(f.title)}</span><b>+ Save</b>
        </button>`).join('')}</div>` : ''}`;
}

// Tonight mode
function viewTonight() {
  const t = state.tonight;
  if (!t.who.length && active()) t.who = [active().id];
  const allReady = state.people.filter((p) => t.who.includes(p.id)).every((p) => p.favorites.length >= MIN_FAVS);
  const key = `tonight:${[...t.who].sort().join('+')}:${t.moods.join(',')}:${t.eras.join(',')}:${t.discovery}:${t.maxRuntime}:${t.useServices}`;
  currentRecs = { key, params: { personIds: t.who, moods: t.moods, eras: t.eras, discovery: t.discovery || null, maxRuntime: t.maxRuntime || null, useServices: t.useServices } };
  const eras = state.settings.includeClassics ? [['classic', 'Pre-\u201980'], ...ERAS] : ERAS;
  const services = state.settings.serviceNames || [];
  return `
  <section class="tonight">
    <header class="section-head reveal"><h1>What are we watching <em>tonight?</em></h1></header>
    <div class="label">Who's watching</div>
    <div class="chips" id="t-who">${state.people.map((p) => `<button class="chip person ${t.who.includes(p.id) ? 'on' : ''}" data-who="${p.id}" style="--c:${p.color}"><span class="dot"></span>${esc(p.name)}</button>`).join('')}</div>
    <div class="label">Mood <span class="hint-inline">pick up to ${MAX_MOODS}, they combine</span></div>
    <div class="mood-grid" id="t-mood">${MOODS.map(([k, v, sub, g]) => `<button class="mood ${t.moods.includes(k) ? 'on' : ''}" data-mood="${k}" style="--g:${g}"><span>${v}</span><small>${sub}</small>${t.moods.includes(k) ? `<i class="ord">${t.moods.indexOf(k) + 1}</i>` : ''}</button>`).join('')}</div>
    ${t.moods.length > 1 ? `<p class="combo">${t.moods.map((k) => esc(MOODS.find((m) => m[0] === k)[1])).join(' <b>+</b> ')}</p>` : ''}
    <div class="label">Era <span class="hint-inline">any if none picked</span></div>
    <div class="chips" id="t-era">${eras.map(([k, v]) => `<button class="chip ${t.eras.includes(k) ? 'on' : ''}" data-era="${k}">${v}</button>`).join('')}</div>
    <div class="label">Familiar or fresh</div>
    <div class="seg" id="t-disc">${DISCOVERY.map(([k, v]) => `<button class="${t.discovery === k ? 'on' : ''}" data-disc="${k}">${v}</button>`).join('')}</div>
    <div class="label">Time</div>
    <div class="seg" id="t-rt">${RUNTIMES.map(([k, v]) => `<button class="${t.maxRuntime === k ? 'on' : ''}" data-rt="${k}">${v}</button>`).join('')}</div>
    <div class="label">Streaming</div>
    ${services.length ? `<label class="toggle"><input type="checkbox" id="t-svc" ${t.useServices ? 'checked' : ''}><span></span>Only what's on ${services.length <= 3 ? esc(services.join(', ')) : `my ${services.length} services`}</label> <button class="link small" id="to-settings">Change</button>`
      : `<button class="btn ghost" id="to-settings">Choose your streaming services</button>`}
    <button class="btn big wide top" data-go ${!t.who.length || !allReady ? 'disabled' : ''}>${!allReady ? 'Everyone needs 5 favorites first' : 'Find tonight\u2019s movie'}</button>
    ${state.recs[key] ? recList(key, currentRecs.params, '') : ''}
  </section>`;
}
function bindTonight(root) {
  bindRecs(root);
  const t = state.tonight;
  const base = root.onclick;
  root.onclick = (e) => {
    const w = e.target.closest('[data-who]');
    if (w) { const id = w.dataset.who; t.who = t.who.includes(id) ? t.who.filter((x) => x !== id) : [...t.who, id]; render(); return; }
    const m = e.target.closest('[data-mood]');
    if (m) {
      const k = m.dataset.mood;
      if (t.moods.includes(k)) t.moods = t.moods.filter((x) => x !== k);
      else if (t.moods.length >= MAX_MOODS) { toast(`Up to ${MAX_MOODS} moods at once`); return; }
      else t.moods = [...t.moods, k];
      render(); return;
    }
    const er = e.target.closest('[data-era]');
    if (er) { const k = er.dataset.era; t.eras = t.eras.includes(k) ? t.eras.filter((x) => x !== k) : [...t.eras, k]; render(); return; }
    const di = e.target.closest('[data-disc]');
    if (di) { t.discovery = di.dataset.disc; render(); return; }
    const r = e.target.closest('[data-rt]');
    if (r) { t.maxRuntime = Number(r.dataset.rt); render(); return; }
    base(e);
  };
  const svc = $('#t-svc', root);
  if (svc) svc.onchange = () => { t.useServices = svc.checked; render(); };
}

// Together: two-person blend
function viewTogether() {
  if (state.people.length < 2) {
    return `<section><header class="section-head"><h1>Movies you'll <em>both</em> love</h1>
      <p class="muted">Add a second person and Kindred blends your fingerprints into picks you'll both enjoy.</p></header>
      <button class="btn big wide" data-add-person-inline>Add a person</button></section>`;
  }
  if (state.together.length !== 2) state.together = state.people.slice(0, 2).map((p) => p.id);
  const [a, b] = state.together.map(personById);
  const key = `together:${[...state.together].sort().join('+')}`;
  currentRecs = { key, params: { personIds: state.together } };
  const readyBoth = a.favorites.length >= MIN_FAVS && b.favorites.length >= MIN_FAVS;
  const shared = a.fingerprint && b.fingerprint ? overlap(a.fingerprint.traits, b.fingerprint.traits) : null;
  const seen = state.vennSeen === key;
  state.vennSeen = key; // play the merge animation once per pairing
  return `
  <section class="together">
    <header class="section-head reveal"><h1>Movies you'll <em>both</em> love</h1></header>
    ${state.people.length > 2 ? `<div class="chips" id="pair">${state.people.map((p) => `<button class="chip person ${state.together.includes(p.id) ? 'on' : ''}" data-pair="${p.id}" style="--c:${p.color}"><span class="dot"></span>${esc(p.name)}</button>`).join('')}</div>` : ''}
    <div class="venn ${seen ? 'seen' : ''}" style="--a:${a.color};--b:${b.color}">
      <div class="circle a"><b>${esc(a.name)}</b>${a.fingerprint ? `<small>${esc(a.fingerprint.headline)}</small>` : '<small>Needs favorites</small>'}</div>
      <div class="circle b"><b>${esc(b.name)}</b>${b.fingerprint ? `<small>${esc(b.fingerprint.headline)}</small>` : '<small>Needs favorites</small>'}</div>
    </div>
    ${a.fingerprint && b.fingerprint ? `<div class="label">Your shapes, overlaid</div><div class="${seen ? 'seen' : ''}">${radar([{ traits: a.fingerprint.traits, color: a.color }, { traits: b.fingerprint.traits, color: b.color }])}</div>
      <div class="legend"><span style="--c:${a.color}">${esc(a.name)}</span><span style="--c:${b.color}">${esc(b.name)}</span></div>` : ''}
    ${shared ? `<div class="label">Where your tastes meet</div><div class="traits">${shared.both.length ? shared.both.map((t) => traitChip(t, 0, false)).join('') : '<span class="muted small">No exact overlap yet. Kindred will look for movies that bridge you.</span>'}</div>` : ''}
    ${!readyBoth ? `<div class="empty">${esc([a, b].filter((p) => p.favorites.length < MIN_FAVS).map((p) => p.name).join(' and '))} still ${[a, b].filter((p) => p.favorites.length < MIN_FAVS).length > 1 ? 'need' : 'needs'} ${MIN_FAVS} favorites. Switch to them at the top, then pick on the Taste tab.</div>`
      : state.recs[key] ? recList(key, currentRecs.params, '') : '<button class="btn big wide" data-go>Blend our tastes</button>'}
  </section>`;
}
function overlap(ta, tb) {
  const norm = (s) => s.toLowerCase().replace(/[^a-z ]/g, '').split(' ').filter((w) => w.length > 3);
  const both = [];
  for (const x of ta) {
    const wx = new Set(norm(x.label));
    const hit = tb.find((y) => y.category === x.category && norm(y.label).some((w) => wx.has(w)));
    if (hit || tb.some((y) => y.label.toLowerCase() === x.label.toLowerCase())) both.push(x);
  }
  return { both };
}
function bindTogether(root) {
  bindRecs(root);
  const base = root.onclick;
  root.onclick = (e) => {
    if (e.target.closest('[data-add-person-inline]')) { promptAddPerson(); return; }
    const pb = e.target.closest('[data-pair]');
    if (pb) {
      const id = pb.dataset.pair;
      state.together = state.together.includes(id) ? state.together.filter((x) => x !== id) : [...state.together.slice(-1), id];
      if (state.together.length < 2) state.together = [...state.together, state.people.find((p) => !state.together.includes(p.id)).id];
      render();
      return;
    }
    base(e);
  };
}

// Settings: streaming services + account
async function openSettings() {
  const mine = new Set((state.settings.services || []).map(Number));
  const isAnon = auth.currentUser?.isAnonymous;
  openSheet(`
    <h2 class="sheet-title">Your streaming services</h2>
    <p class="muted">Tonight mode only shows what you can play right now.</p>
    <div id="svc" class="svc-grid"><div class="loading-row">Loading services…</div></div>
    <button class="btn big wide top" id="svc-save">Save</button>
    <hr>
    <h2 class="sheet-title small">Recommendations</h2>
    <label class="toggle"><input type="checkbox" id="classics" ${state.settings.includeClassics ? 'checked' : ''}><span></span>Include movies before 1980</label>
    <hr>
    <h2 class="sheet-title small">Account</h2>
    ${isAnon ? `<p class="muted small">Your profiles live on this device. Link Google to keep them and use them on another phone.</p><button class="btn ghost wide" id="google">Save with Google</button>`
      : `<p class="muted small">Signed in as ${esc(auth.currentUser?.email || 'you')}.</p><button class="btn ghost wide" id="out">Sign out</button>`}
    ${state.people.length ? `<button class="btn danger wide top" id="del-person">Delete ${esc(active().name)}'s profile</button>` : ''}`,
  async (root) => {
    try {
      const { providers } = await call('providers', { region: state.settings.region || 'US' });
      $('#svc', root).innerHTML = providers.map((p) => `
        <button class="svc ${mine.has(p.id) ? 'on' : ''}" data-id="${p.id}" data-name="${esc(p.name)}">
          ${p.logo ? `<img src="${p.logo}" alt="">` : ''}<span>${esc(p.name)}</span></button>`).join('');
      $('#svc', root).onclick = (e) => { const b = e.target.closest('.svc'); if (b) b.classList.toggle('on'); };
    } catch (e) { $('#svc', root).innerHTML = `<p class="error">${esc(friendlyError(e))}</p>`; }
    $('#svc-save', root).onclick = async () => {
      const on = [...root.querySelectorAll('.svc.on')];
      await F.setDoc(uidRef(), { services: on.map((b) => Number(b.dataset.id)), serviceNames: on.map((b) => b.dataset.name), region: state.settings.region || 'US' }, { merge: true });
      state.tonight.useServices = on.length > 0;
      closeSheet();
      toast('Saved');
    };
    $('#classics', root).onchange = async (e) => {
      await F.setDoc(uidRef(), { includeClassics: e.target.checked }, { merge: true });
      for (const k of Object.keys(state.recs)) delete state.recs[k];
      persistRecs();
      starterCache.page = 0; starterCache.items = [];
      toast(e.target.checked ? 'Classics are back in the mix' : 'Only 1980 and later from now on');
    };
    const g = $('#google', root);
    if (g) g.onclick = async () => { try { const r = await linkGoogle(); toast(r === 'linked' ? 'Saved to your Google account' : 'Switched to your Google account'); closeSheet(); } catch (e) { toast(friendlyError(e)); } };
    const o = $('#out', root);
    if (o) o.onclick = signOut;
    const d = $('#del-person', root);
    if (d) d.onclick = async () => {
      if (d.dataset.armed) { const id = active().id; closeSheet(); await F.deleteDoc(personRef(id)); state.activeId = null; localStorage.removeItem('kindred.active'); }
      else { d.dataset.armed = '1'; d.textContent = 'Tap again to delete for good'; }
    };
  });
}

// ---------- boot ----------
document.querySelector('.nav').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) go(b.dataset.tab);
});
$('#settings-btn').addEventListener('click', openSettings);

const fromHash = location.hash.slice(1);
if (['taste', 'discover', 'tonight', 'together'].includes(fromHash)) state.tab = fromHash;

try {
  await ready();
  F.onSnapshot(uidRef(), (snap) => { state.settings = snap.data() || {}; });
  F.onSnapshot(F.query(peopleCol(), F.orderBy('createdAt')), (snap) => {
    state.people = snap.docs.map((d) => {
      return { id: d.id, favorites: [], feedback: {}, ...d.data() };
    });
    if (!active() && state.people[0]) state.activeId = state.people[0].id;
    // Re-render unless the user is typing in a search box.
    if (!(document.activeElement && document.activeElement.id === 'q')) render();
  });
  document.body.classList.remove('booting');
} catch (e) {
  $('#view').innerHTML = `<p class="error pad">Couldn't start Kindred: ${esc(friendlyError(e))}</p>`;
  document.body.classList.remove('booting');
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// Install as an app: Chrome/Android hands us a prompt; iPhone needs Share > Add to Home Screen.
let installPrompt = null;
const installBtn = $('#install-btn');
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; installBtn.hidden = false; });
window.addEventListener('appinstalled', () => { installBtn.hidden = true; toast('Kindred is on your home screen'); });
if (!standalone && /iphone|ipad/i.test(navigator.userAgent)) installBtn.hidden = false;
installBtn.addEventListener('click', async () => {
  if (installPrompt) {
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    installBtn.hidden = true;
  } else {
    openSheet(`<h2 class="sheet-title">Install Kindred</h2><p>Tap the <b>Share</b> button in Safari, then <b>Add to Home Screen</b>. Kindred opens full screen like any other app.</p><button class="btn big wide top" data-close>Got it</button>`);
  }
});

// Kindred client. Vanilla ES modules, no build step.
import { auth, db, F, ready, call, linkGoogle, signOut } from './firebase.js';
import { cycle, decoder, matcher, fusion, posterSkeletons, lineSkeletons } from './loaders.js';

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
const GENRE_LIST = [[28, 'Action'], [35, 'Comedy'], [18, 'Drama'], [53, 'Thriller'], [80, 'Crime'], [878, 'Science Fiction'], [27, 'Horror'], [10749, 'Romance'], [12, 'Adventure'], [9648, 'Mystery'], [16, 'Animation'], [14, 'Fantasy'], [36, 'History'], [10752, 'War'], [99, 'Documentary'], [10751, 'Family'], [10402, 'Music'], [37, 'Western']];
const gLabel = (n) => (n === 'Science Fiction' ? 'Sci-Fi' : n);
const MAX_GENRES = 3;
// Specific story types, finer than genres. Keys match the server's THEMES.
const THEMES = [
  ['proving', 'Proving ground', 'Story shape'], ['rivals', 'Head to head', 'Story shape'], ['ticking', 'Ticking clock', 'Story shape'], ['onenight', 'One crazy night', 'Story shape'], ['plan', 'The big plan', 'Story shape'],
  ['revenge', 'Revenge', 'Story shape'], ['underdog', 'Underdog rising', 'Story shape'], ['outofwater', 'Fish out of water', 'Story shape'], ['trapped', 'Trapped together', 'Story shape'], ['catmouse', 'Cat and mouse', 'Story shape'],
  ['bromance', 'Bromance', 'People'], ['duo', 'Unlikely duo', 'People'], ['family', 'Found family', 'People'], ['mentor', 'Mentor and rookie', 'People'], ['genius', 'Genius at work', 'People'],
  ['bleak', 'Unhappy ending', 'How it leaves you'], ['bittersweet', 'Bittersweet', 'How it leaves you'], ['twist', 'Twist you didn\u2019t see', 'How it leaves you'], ['feelgood', 'Feel-good guaranteed', 'How it leaves you'], ['think', 'Makes you think', 'How it leaves you'],
  ['idiots', 'Lovable idiots', 'Comedy'], ['raunchy', 'Raunchy and loud', 'Comedy'], ['deadpan', 'Deadpan and dry', 'Comedy'], ['cringe', 'Cringe comedy', 'Comedy'], ['spoof', 'Spoof', 'Comedy'],
  ['workplace', 'Workplace chaos', 'Comedy'], ['darkcomedy', 'Dark comedy', 'Comedy'], ['actioncomedy', 'Action comedy', 'Comedy'], ['romcom', 'Rom-com with bite', 'Comedy'], ['quotable', 'Endlessly quotable', 'Comedy'],
];
const THEME_GROUPS = [...new Set(THEMES.map((t) => t[2]))];
const themeLabel = (k) => (THEMES.find(([x]) => x === k) || [, k])[1];
const MAX_THEMES = 3;
const MAX_REFS = 3;
// Stremio deep link (stremio-addon-sdk docs/deep-links.md): movie detail by IMDb id, else a search.
const stremioUrl = (m) => (m.imdbId ? `stremio:///detail/movie/${m.imdbId}/${m.imdbId}` : `stremio:///search?search=${encodeURIComponent(m.title)}`);
const googleUrl = (m) => `https://www.google.com/search?q=${encodeURIComponent(`${m.title} ${m.year || ''} movie`)}`;
const freshTonight = () => ({ actors: [], actorMode: 'in', nudity: '', moods: [], genres: [], themes: [], refs: [], eras: [], discovery: '', maxRuntime: 0, who: [], useServices: true, savedId: null });

const state = {
  settings: {},
  people: [],
  activeId: localStorage.getItem('kindred.active') || null,
  tab: 'taste',
  recs: {}, // key -> { picks, loading, error }
  tonight: freshTonight(),
  tonightMore: false,
  pickGenre: 0,
  decoded: new Set(), // movie ids whose trait analysis exists
  buildT0: {}, // person id -> when their fingerprint build started
  live: { code: localStorage.getItem('kindred.live') || null, doc: null },
  pendingJoin: null,
  togetherLocal: false,
  together: [],
  pickerOpen: false,
  building: new Set(), // person ids whose fingerprint is being rebuilt
  discoverView: 'picks', // 'picks' | 'later'
  tonightView: 'build', // 'build' | 'results'
  useTaste: localStorage.getItem('kindred.useTaste') !== '0', // let Tonight and Face-off lean on your taste
};

// Recommendations survive a refresh: they're kept on this device until replaced.
try {
  const saved = JSON.parse(localStorage.getItem('kindred.recs') || '{}');
  for (const [k, v] of Object.entries(saved)) if (v && Array.isArray(v.picks)) state.recs[k] = { picks: v.picks.map((pk) => ({ ...pk, _seen: false })), loading: false };
} catch { /* ignore a corrupt cache */ }
// The Tonight search and whether its results are showing survive leaving the app, until the user clears them.
try {
  const tn = JSON.parse(localStorage.getItem('kindred.tonightState') || 'null');
  if (tn && tn.tonight && typeof tn.tonight === 'object') { state.tonight = { ...freshTonight(), ...tn.tonight }; state.tonightView = tn.view === 'results' ? 'results' : 'build'; }
} catch { /* ignore */ }
// "Use my taste" switch shared by Tonight and Face-off. Shown only when someone has a fingerprint to use.
function tasteToggle(ids) {
  const who = ids.map(personById).filter((p) => p?.fingerprint);
  if (!who.length) return '';
  const name = who.length === 1 ? who[0].fingerprint.name || 'your taste' : 'your tastes';
  return `<label class="taste-toggle ${state.useTaste ? 'on' : ''}"><span><b>Use my taste</b><small>${state.useTaste ? `Blending in \u201c${esc(name)}\u201d` : 'Only this search\u2019s choices'}</small></span><input type="checkbox" data-usetaste ${state.useTaste ? 'checked' : ''}><i></i></label>`;
}
document.addEventListener('change', (e) => {
  if (!e.target.matches('[data-usetaste]')) return;
  state.useTaste = e.target.checked;
  localStorage.setItem('kindred.useTaste', state.useTaste ? '1' : '0');
  render();
});
function persistTonight() {
  try { localStorage.setItem('kindred.tonightState', JSON.stringify({ tonight: state.tonight, view: state.tonightView })); } catch { /* not critical */ }
}
function persistRecs() {
  const keep = {};
  // Keep the newest few result sets; live-session results come back from Firestore anyway.
  for (const [k, v] of Object.entries(state.recs).filter(([k]) => !k.startsWith('live:')).slice(-8)) if (v.picks?.length) keep[k] = { picks: v.picks.map(({ _seen, _fb, ...rest }) => rest) };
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

function openSheet(html, onMount, cls = '') {
  const sheet = $('#sheet');
  $('.sheet-panel', sheet).className = `sheet-panel ${cls}`;
  $('#sheet-body').innerHTML = html;
  sheet.hidden = false;
  requestAnimationFrame(() => sheet.classList.add('open'));
  onMount && onMount($('#sheet-body'));
}
function closeSheet() {
  const sheet = $('#sheet');
  sheet.classList.remove('open', 'typing');
  setTimeout(() => { sheet.hidden = true; $('#sheet-body').innerHTML = ''; }, 220);
}
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet' || e.target.closest('[data-close]')) closeSheet(); });
// While typing in a sheet, pin it to the top of the visible area so results stay above the keyboard.
{
  const sheet = $('#sheet');
  const vv = window.visualViewport;
  const fit = () => { if (!vv) return; sheet.style.setProperty('--vvh', `${vv.height}px`); sheet.style.setProperty('--vvt', `${vv.offsetTop}px`); };
  vv?.addEventListener('resize', fit); vv?.addEventListener('scroll', fit);
  const isField = (el) => el?.matches?.('input[type=search], input[type=text], input:not([type])');
  let off;
  sheet.addEventListener('focusin', (e) => { if (!isField(e.target)) return; clearTimeout(off); fit(); sheet.classList.add('typing'); $('.sheet-panel', sheet).scrollTop = 0; });
  sheet.addEventListener('focusout', (e) => { if (!isField(e.target)) return; off = setTimeout(() => { if (!isField(document.activeElement)) sheet.classList.remove('typing'); }, 150); });
}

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

// Watch the shared movie cache so the decoder can light up each favorite as it's analyzed.
const decodeWatchers = {};
function watchDecoding(person) {
  stopDecoding(person.id);
  decodeWatchers[person.id] = person.favorites.map((f) => F.onSnapshot(F.doc(db, 'movies', String(f.id)), (snap) => {
    if (!snap.exists() || !snap.get('analysis') || state.decoded.has(f.id)) return;
    state.decoded.add(f.id);
    paintDecoder(person.id);
  }, () => {}));
}
function stopDecoding(id) { (decodeWatchers[id] || []).forEach((u) => u()); delete decodeWatchers[id]; }
function paintDecoder(id) {
  const el = document.querySelector(`[data-decoder="${id}"]`);
  const p = personById(id);
  if (!el || !p) return;
  el.querySelectorAll('[data-dec]').forEach((d) => d.classList.toggle('done', state.decoded.has(Number(d.dataset.dec))));
  const done = p.favorites.filter((f) => state.decoded.has(f.id)).length;
  el.querySelector('.dec-n').textContent = done;
  if (done === p.favorites.length) render(); // switch the caption to the final step
}

async function rebuildFingerprint(person, quiet = false) {
  if (state.building.has(person.id)) return;
  state.building.add(person.id);
  state.buildT0[person.id] = Date.now();
  watchDecoding(person);
  render();
  try {
    const { fingerprint } = await call('fingerprint', { personId: person.id });
    // The function result lands before the Firestore listener catches up; apply it now so
    // nothing sees a missing fingerprint and starts a second build.
    const live = personById(person.id) || person;
    live.fingerprint = fingerprint;
    live.fingerprintHash = live.favorites.map((f) => f.id).sort((a, b) => a - b).join(',');
    for (const k of Object.keys(state.recs)) if (k.includes(person.id)) delete state.recs[k];
    if (quiet !== 'silent') toast(quiet ? `${person.name}'s fingerprint just got sharper` : 'Fingerprint ready');
  } catch (e) {
    toast(friendlyError(e), 4000);
  } finally {
    state.building.delete(person.id);
    stopDecoding(person.id);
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
    director: m.directors?.[0] || null, ratings: m.ratings || null, rating: m.rating ?? null, imdbId: m.imdbId || null, backdrop: m.backdrop || null, overview: m.overview || '', genres: (m.genres || []).slice(0, 2), castPeople: m.castPeople || null, addedAt: Date.now(),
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
  if (cur.loading) return; // one request per list at a time
  const run = {}; // identity token: a cancelled or replaced request is ignored when it returns
  state.recs[key] = { ...cur, loading: true, error: null, t0: Date.now(), run };
  if (!more) document.body.classList.remove('scan-min');
  render();
  try {
    const exclude = more ? cur.picks.map((p) => p.movie.id) : [];
    const excludeTitles = more ? cur.picks.map((p) => `${p.movie.title} (${p.movie.year})`) : [];
    const res = await call('recommend', { ...params, exclude, excludeTitles });
    if (state.recs[key]?.run !== run) return;
    state.recs[key] = { picks: more ? [...cur.picks, ...res.picks] : res.picks, loading: false, people: res.people };
    persistRecs();
  } catch (e) {
    if (state.recs[key]?.run !== run) return;
    state.recs[key] = { ...cur, loading: false, error: friendlyError(e) };
  }
  render();
}

/** Stop waiting on the current search: keep any picks already shown, otherwise step back. */
function cancelRecs() {
  const key = currentRecs?.key;
  const r = key && state.recs[key];
  document.body.classList.remove('scan-min');
  if (r?.loading) {
    if (r.picks?.length) state.recs[key] = { picks: r.picks, loading: false, people: r.people };
    else delete state.recs[key];
  }
  if (state.tab === 'tonight' && !state.recs[key]) state.tonightView = 'build';
  if (state.tab === 'duel' && state.duel.phase === 'done' && !state.recs[key]) { state.duel = { phase: 'genre' }; saveDuel(); }
  toast('Search cancelled');
  transition(() => { render(); window.scrollTo({ top: 0 }); });
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-cancelrecs]')) cancelRecs(); });

const searchCache = new Map();
async function searchMovies(term) {
  const k = term.toLowerCase();
  if (!searchCache.has(k)) searchCache.set(k, call('search', { q: term }).then((r) => r.results).catch((e) => { searchCache.delete(k); throw e; }));
  return searchCache.get(k);
}

// ---------- rendering ----------
const TABS = ['taste', 'discover', 'duel', 'tonight', 'together'];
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

/** Swap a view's HTML only when it changed; repeat renders of the same view skip entrance animations. */
/** Replace an element's HTML but keep where each sideways row (and the element itself) was scrolled to. */
const ROWS = '.rail, .vibes, .cast-rail, .saved-pills, .chips-row, .liked-row';
function keepScroll(el, fn) {
  const rows = [...el.querySelectorAll(ROWS)].map((r) => r.scrollLeft);
  const top = el.scrollTop;
  fn();
  el.querySelectorAll(ROWS).forEach((r, i) => { if (rows[i]) r.scrollLeft = rows[i]; });
  if (top) el.scrollTop = top;
}

function paint(view, name, html, bind) {
  if (view.dataset.v === name && view._html === html) return;
  const same = view.dataset.v === name;
  view.classList.toggle('settled', same);
  view.dataset.v = name;
  view._html = html;
  if (same) keepScroll(view, () => { view.innerHTML = html; });
  else view.innerHTML = html;
  bind && bind(view);
}

function render() {
  // Don't yank a search box out from under someone typing; catch up when they leave it.
  const ae = document.activeElement;
  if (ae && ae.matches && ae.matches('#view input[type=search]') && ae.value && !pickerMode(active())) { state.deferRender = true; return; }
  renderPeopleBar();
  renderLivePill();
  document.body.classList.toggle('duel-full', state.tab === 'duel' && ['loading', 'play'].includes(state.duel.phase));
  const idx = TABS.indexOf(state.tab);
  document.querySelectorAll('.nav button').forEach((b) => b.classList.toggle('on', b.dataset.tab === state.tab));
  $('.nav .pill').style.transform = `translateX(${idx * 100}%)`;
  const view = $('#view');
  if (!state.people.length) { paint(view, 'welcome', viewWelcome(), bindWelcome); return; }
  const p = active();
  // Stay in the picker until the user taps the button, even after passing the minimum.
  if (pickerMode(p)) state.pickerOpen = true;
  // The picker updates in place so poster animations and scroll position survive each tap.
  if (pickerMode(p) && view.dataset.picker === p.id) { refreshPicker(view, p); return; }
  view.dataset.picker = '';
  if (state.tab === 'taste') {
    if (pickerMode(p)) { view.dataset.v = ''; view.innerHTML = viewPicker(p); view.dataset.picker = p.id; bindPicker(view, p); }
    else paint(view, `taste:${p.id}:${!!p.fingerprint}`, viewTaste(p), (v) => bindTaste(v, p));
  }
  if (state.tab === 'discover') paint(view, `discover:${p.id}:${state.discoverView}`, viewDiscover(p), (v) => bindDiscover(v, p));
  if (state.tab === 'duel') { const d = state.duel; paint(view, `duel:${d.phase}:${d.round || 0}:${d.pair ? d.pair[0].id : ''}:${d.key || ''}`, viewDuel(), bindDuel); }
  if (state.tab === 'tonight') { persistTonight(); paint(view, `tonight:${state.tonightView}`, viewTonight(), bindTonight); }
  if (state.tab === 'together') paint(view, `together:${state.live.code || ''}:${state.togetherLocal}`, viewTogether(), bindTogether);
}

function renderLivePill() {
  const pill = $('#live-pill');
  const show = !!state.live.code && state.tab !== 'together';
  pill.hidden = !show;
  if (!show) return;
  const d = state.live.doc;
  const html = `<span class="pulse"></span>${d?.status === 'done' ? 'Your picks are ready' : d?.status === 'cooking' ? 'Picking your movies…' : `Movie night · ${state.live.code}`}`;
  if (pill._html !== html) { pill._html = html; pill.innerHTML = html; }
}

function renderPeopleBar() {
  const bar = $('#people');
  const p = active();
  const html = state.people.map((x) => `
    <button class="av ${p && x.id === p.id ? 'on' : ''}" data-person="${x.id}" style="--c:${x.color}" aria-label="${esc(x.name)}">
      <span>${esc(x.name[0]?.toUpperCase() || '?')}</span><b>${esc(x.name)}</b>
    </button>`).join('') + (state.people.length ? `<button class="av add" data-add-person aria-label="Add a person">+</button>` : '');
  // Only touch the DOM when something changed, so avatars don't redraw on every render.
  if (bar._html !== html) { bar._html = html; bar.innerHTML = html; }
  bar.onclick = (e) => {
    const b = e.target.closest('[data-person]');
    if (b && b.dataset.person !== state.activeId) { state.pickerOpen = false; transition(() => setActive(b.dataset.person)); }
    if (e.target.closest('[data-add-person]')) promptAddPerson();
  };
}

function promptAddPerson() {
  openSheet(`
    <h2 class="sheet-title">Who else watches?</h2>
    <p class="muted">Everyone gets their own taste. Together blends them.</p>
    <form class="row gap" id="add-form"><input id="add-name" placeholder="Name" maxlength="30" autocomplete="off" required><button class="btn">Add</button></form>`,
  (root) => {
    $('#add-name', root).focus();
    $('#add-form', root).onsubmit = async (e) => { e.preventDefault(); closeSheet(); state.tab = 'taste'; await addPerson($('#add-name', root).value); };
  });
}

// Welcome
function viewWelcome() {
  if (state.pendingJoin) return `
  <section class="hero reveal">
    <div class="orbs" aria-hidden="true"><span></span><span></span></div>
    <h1>You're invited to <em>movie night.</em></h1>
    <p class="lede">Kindred finds a movie you'll both like, based on <b>why</b> you love the movies you love. First, your name.</p>
    <form id="welcome-form" class="stack">
      <input id="w-name" placeholder="Your first name" maxlength="30" autocomplete="given-name" required>
      <button class="btn big">Join</button>
    </form>
  </section>`;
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
      <p class="muted">Pick ${MIN_FAVS} to ${MAX_FAVS}. The more different, the better.</p>
    </header>
    <div class="search">
      <input id="q" type="search" placeholder="Search any movie" autocomplete="off" enterkeyhint="search">
      <div id="ac" class="ac" hidden></div>
    </div>
    <div class="genre-row" id="genres">
      <button class="gchip ${!state.pickGenre ? 'on' : ''}" data-genre="0">Top picks</button>
      ${GENRE_LIST.map(([id, name]) => `<button class="gchip ${state.pickGenre === id ? 'on' : ''}" data-genre="${id}">${gLabel(name)}</button>`).join('')}
    </div>
    <div class="fav-strip" id="strip" data-empty="Tap posters to add them here">${stripHTML(p)}</div>
    <div id="grid" class="poster-grid">${posterSkeletons()}</div>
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

// One poster list per genre, fetched once per session; a second tap never refetches.
const starterCaches = {};
const starterCache = () => (starterCaches[state.pickGenre] ||= { page: 0, items: [], loading: null });
function clearStarters() { for (const k of Object.keys(starterCaches)) delete starterCaches[k]; }
async function loadStarters(grid, p, next = false) {
  const genre = state.pickGenre;
  const c = starterCache();
  if (next || !c.items.length) {
    c.loading ||= (async () => {
      const res = await call('starter', { page: c.page + 1, genre: genre || undefined });
      c.page += 1;
      const known = new Set(c.items.map((m) => m.id));
      c.items.push(...res.results.filter((m) => !known.has(m.id)));
    })().finally(() => { c.loading = null; });
    await c.loading;
  }
  if (state.pickGenre === genre && grid.isConnected) paintGrid(grid, p);
}
/** Appends only posters not yet on screen, with a staggered entrance. */
function paintGrid(grid, p) {
  if (grid.querySelector('.ghost-tile')) grid.innerHTML = '';
  const items = starterCache().items;
  const shown = grid.querySelectorAll('.poster').length;
  const favIds = new Set(p.favorites.map((f) => f.id));
  grid.insertAdjacentHTML('beforeend', items.slice(shown).map((m, i) => `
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

const upgraded = new Set();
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
    if (t.closest('#start-over')) openStartOver(p);
  };
  if (!p.fingerprint && !state.building.has(p.id)) rebuildFingerprint(p);
  // Fingerprints from before style names existed get one quiet upgrade.
  else if (p.fingerprint && !p.fingerprint.name && !state.building.has(p.id) && !upgraded.has(p.id)) { upgraded.add(p.id); rebuildFingerprint(p, 'silent'); }
  // A page refresh mid-build loses the in-flight call; the decoder still needs its progress feed.
  if (state.building.has(p.id) && !decodeWatchers[p.id]) watchDecoding(p);
}

function openStartOver(p) {
  openSheet(`
    <h2 class="sheet-title">Start over?</h2>
    <p class="muted">This clears ${esc(p.name)}\u2019s ${p.favorites.length} favorites and taste so you can pick fresh. Watch later and saved searches stay.</p>
    <div class="row gap top"><button class="btn ghost flex" data-close>Cancel</button><button class="btn flex" id="so-go">Clear and pick again</button></div>`, (root) => {
    $('#so-go', root).onclick = async () => {
      $('#so-go', root).disabled = true;
      await F.updateDoc(personRef(p.id), { favorites: [], fingerprint: F.deleteField(), fingerprintHash: F.deleteField(), removedTraits: [], shown: {} });
      for (const k of Object.keys(state.recs)) if (k.includes(p.id)) delete state.recs[k];
      persistRecs();
      closeSheet();
      state.pickerOpen = true;
      transition(() => { render(); window.scrollTo({ top: 0 }); });
      toast('Cleared. Pick your favorites.');
    };
  });
}

function bindPicker(root, p) {
  const grid = $('#grid', root);
  const fill = () => loadStarters(grid, active()).then(() => { const m = $('#more-posters', root); if (m) m.hidden = false; }).catch((e) => { grid.innerHTML = `<p class="error">${esc(friendlyError(e))}</p>`; });
  fill();
  requestAnimationFrame(() => { const on = $('#genres .on', root); if (on && state.pickGenre) on.scrollIntoView({ inline: 'center', block: 'nearest' }); });

  // Spotlight that follows the pointer across posters.
  grid.addEventListener('pointermove', (e) => {
    const card = e.target.closest('.poster');
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
    card.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
  });

  root.onclick = async (e) => {
    const gb = e.target.closest('[data-genre]');
    if (gb) {
      state.pickGenre = Number(gb.dataset.genre);
      root.querySelectorAll('[data-genre]').forEach((b) => b.classList.toggle('on', b === gb));
      gb.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
      grid.innerHTML = posterSkeletons();
      fill();
      return;
    }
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
    const more = e.target.closest('#more-posters');
    if (more) { more.classList.add('busy'); loadStarters(grid, active(), true).finally(() => more.classList.remove('busy')); }
    if (e.target.closest('#build')) {
      const me = active();
      state.pickerOpen = false;
      const stale = !me.fingerprint || me.fingerprintHash !== me.favorites.map((f) => f.id).sort((a, b) => a - b).join(',');
      if (stale) rebuildFingerprint(me);
      $('#view').dataset.picker = '';
      transition(() => { render(); window.scrollTo({ top: 0 }); });
    }
  };

  const q = $('#q', root), ac = $('#ac', root);
  const search = debounce(async () => {
    const term = q.value.trim();
    if (term.length < 2) { ac.hidden = true; return; }
    try {
      const results = await searchMovies(term);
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

/** Traits as a board: core traits are big tiles, the rest are small chips. Size carries weight. */
function traitBoard(fp) {
  const idx = fp.traits.map((t, i) => [t, i]);
  const core = idx.filter(([t]) => (t.weight || 1) >= 3 || t.pinned);
  const rest = idx.filter(([t]) => !((t.weight || 1) >= 3 || t.pinned));
  const tile = ([t, i]) => { const c = CAT[t.category] || CAT.tone; return `<button class="core-tile" data-trait="${i}" style="--c:${c.color};animation-delay:${Math.min(i, 10) * 50}ms"><span class="cat">${c.name}${t.pinned ? ' · pinned' : ''}</span><b>${esc(t.label)}</b></button>`; };
  const chip = ([t, i]) => { const c = CAT[t.category] || CAT.tone; return `<button class="lean ${(t.weight || 1) === 1 ? 'faint' : ''}" data-trait="${i}" style="--c:${c.color};animation-delay:${Math.min(i, 12) * 40}ms"><i></i>${esc(t.label)}</button>`; };
  return `
    ${core.length ? `<div class="label">Core</div><div class="core-grid">${core.map(tile).join('')}</div>` : ''}
    <div class="label">Also you</div>
    <div class="leans">${rest.map(chip).join('')}<button class="lean add" id="add-trait">+ Add</button></div>`;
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
  if (building && !fp) return `<section class="taste reveal"><article class="fp-card" style="--pc:${p.color}"><div class="eyebrow">${esc(p.name)} · taste fingerprint</div>${decoder(p, state.decoded, state.buildT0[p.id] || Date.now())}</article></section>`;
  const art = p.favorites.filter((f) => f.poster).slice(0, 8);
  return `
  <section class="taste cine reveal" style="--pc:${p.color}">
    <header class="th">
      <div class="th-art" aria-hidden="true">${art.map((f, i) => `<img src="${f.poster}" alt="" style="--i:${i}">`).join('')}</div>
      <div class="th-c">
        <div class="th-tag">${esc(p.name)}’s taste</div>
        ${fp.name ? `<h1 class="th-name">${esc(fp.name)}</h1><p class="th-line">${esc(fp.tagline)}</p>` : `<h1 class="th-name long">${esc(fp.headline)}</h1>`}
        <div class="th-acts">
          <button class="btn flex" id="to-discover">See my picks</button>
          <button class="btn ghost" id="rebuild" ${building ? 'disabled' : ''}>${building ? 'Updating…' : 'Rebuild'}</button>
        </div>
      </div>
    </header>

    <div class="rail-head"><h3>Your fingerprint</h3></div>
    <div class="th-radar">${radar([{ traits: fp.traits, color: p.color }])}</div>
    <details class="fp-more"><summary>Why this fits you</summary><p>${esc(fp.summary)}</p></details>
    <div class="th-traits">${traitBoard(fp)}</div>
    ${fp.coincidences?.length ? `<div class="not-row"><span>Not about</span>${fp.coincidences.slice(0, 4).map((x) => `<s>${esc(x)}</s>`).join('')}</div>` : ''}
    ${fp.avoid?.length ? `<div class="not-row"><span>Steering clear</span>${fp.avoid.slice(0, 4).map((x) => `<i>${esc(x)}</i>`).join('')}</div>` : ''}

    <div class="rail-head"><h3>Built from <span>${p.favorites.length}/${MAX_FAVS}</span></h3><span class="rh-acts"><button class="link" id="add-favs">Edit</button><button class="link muted-link" id="start-over">Start over</button></span></div>
    <div class="rail th-favs">${p.favorites.map((f, i) => `
      <button class="tile" data-fav="${f.id}" style="animation-delay:${Math.min(i, 20) * 30}ms">
        <span class="tile-art">${f.poster ? `<img src="${f.poster}" alt="" loading="lazy">` : `<span class="noimg">${esc(f.title)}</span>`}${f.note ? '<span class="note-dot" title="You added a note">✎</span>' : ''}</span>
        <span class="tile-t">${esc(f.title)}</span><span class="tile-m">${f.year ?? ''}</span>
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

const analysisCache = new Map();
async function openMovieSheet(p, id) {
  const f = p.favorites.find((x) => x.id === id);
  openSheet(`
    <div class="movie-head">
      ${f.poster ? `<img src="${f.poster}" alt="">` : ''}
      <div><h2 class="sheet-title">${esc(f.title)}</h2><div class="muted">${f.year ?? ''}</div></div>
    </div>
    <label class="label" for="note">What did you love about it? <span class="muted">(optional)</span></label>
    <textarea id="note" rows="2" maxlength="200" placeholder="e.g. the whole movie is one frantic day of phone calls">${esc(f.note)}</textarea>
    <div id="breakdown">${analysisCache.has(id) ? '' : `<div class="sheet-wait"><div class="meters ghost">${['Energy', 'Intensity', 'Humor', 'Darkness', 'Complexity'].map((k) => `<div><span>${k}</span><i></i></div>`).join('')}</div>${lineSkeletons(5)}<p class="dec-status small">${cycle(['Reading the pacing', 'Mapping the structure', 'Listening to the dialogue', 'Naming the craft'], { ms: 2400 })}</p></div>`}</div>
    <div class="row gap top"><button class="btn flex" data-close>Done</button><button class="btn danger" id="unfav">Remove</button></div>`,
  async (root) => {
    const note = $('#note', root);
    note.addEventListener('change', () => setNote(p, id, note.value));
    note.addEventListener('blur', () => setNote(p, id, note.value));
    $('#unfav', root).onclick = async () => { closeSheet(); await toggleFavorite(p, f); };
    try {
      if (!analysisCache.has(id)) analysisCache.set(id, call('analyze', { id }).catch((e) => { analysisCache.delete(id); throw e; }));
      const { analysis: a, detail: d } = await analysisCache.get(id);
      const box = $('#breakdown', root);
      if (!box) return;
      box.innerHTML = `
        <p class="appeal">${esc(a.appeal)}</p>
        <div class="meters">${[['Energy', a.energy], ['Intensity', a.intensity], ['Humor', a.humor], ['Darkness', a.darkness], ['Complexity', a.complexity]].map(([k, v]) => `<div><span>${k}</span><i style="--v:${v}"></i></div>`).join('')}</div>
        <ul class="breakdown">${a.traits.map((t) => { const c = CAT[t.category] || CAT.tone; return `<li style="--c:${c.color}"><span class="cat">${c.name}</span><b>${esc(t.label)}</b><p>${esc(t.detail)}</p></li>`; }).join('')}</ul>
        ${a.surface?.length ? `<p class="ignore"><b>Surface labels we ignore:</b> ${a.surface.map(esc).join(' · ')}</p>` : ''}
        <p class="muted small">${esc(d.directors.join(', '))}${d.runtime ? ` · ${d.runtime} min` : ''} · <a class="g-link" href="${googleUrl(d)}" target="_blank" rel="noopener">Search Google ↗</a></p>`;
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
    ${r.imdb != null ? `<span class="pill imdb" title="IMDb">IMDb ${r.imdb.toFixed(1)}</span>` : m.rating ? `<span class="pill imdb" title="TMDB user score">★ ${Number(m.rating).toFixed(1)}</span>` : ''}
  </div>`;
}

const icon = (d, fill = false) => `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  save: (on) => icon('<path d="M6 3.5h12v17l-6-4-6 4z"/>', on),
  up: (on) => icon('<path d="M7 10v10H4V10zM7 10l4-7c1.5 0 2.5 1 2.2 2.6L12.6 9H19a2 2 0 0 1 2 2.3l-1.3 7A2 2 0 0 1 17.7 20H7"/>', on),
  down: (on) => icon('<path d="M17 14V4h3v10zM17 14l-4 7c-1.5 0-2.5-1-2.2-2.6l.6-3.4H5a2 2 0 0 1-2-2.3l1.3-7A2 2 0 0 1 6.3 4H17"/>', on),
  heart: (on) => icon('<path d="M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 7.5 2.8C19.5 15.4 12 20 12 20z"/>', on),
};
const G_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z"/><path fill="currentColor" opacity=".8" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z"/><path fill="currentColor" opacity=".6" d="M6.4 14a6 6 0 0 1 0-3.9V7.5H3.1a10 10 0 0 0 0 9.1L6.4 14Z"/><path fill="currentColor" opacity=".9" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.8-2.8A10 10 0 0 0 3.1 7.5L6.4 10C7.2 7.7 9.4 6 12 6Z"/></svg>';
const S_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M12 2 22 12 12 22 2 12Z" opacity=".35"/><path fill="currentColor" d="M10 8.5v7l5.5-3.5Z"/></svg>';
const quickLinks = (m) => `<div class="quick">
  <a class="q-btn stremio" href="${stremioUrl(m)}" aria-label="Open ${esc(m.title)} in Stremio">${S_ICON}<span>Stremio</span></a>
  <a class="q-btn" href="${googleUrl(m)}" target="_blank" rel="noopener" aria-label="Search ${esc(m.title)} on Google">${G_ICON}</a></div>`;
const nameColor = (name) => state.people.find((q) => q.name === name)?.color
  || Object.values(state.live.doc?.members || {}).find((m) => m.name === name)?.color || '#aaa';

const fmtRuntime = (n) => (n ? (n >= 60 ? `${Math.floor(n / 60)}h${n % 60 ? ` ${n % 60}m` : ''}` : `${n}m`) : '');
const pickMeta = (m) => [m.year, fmtRuntime(m.runtime), m.genres?.[0]].filter(Boolean).map(esc).join(' \u00b7 ');
const fbOf = (pick, personIds) => pick._fb ?? (personById(personIds[0])?.feedback?.[pick.movie.id]?.v || 0);

/** The top pick, full width: backdrop, title, match, one-line why, and the main actions. */
function heroCard(pick, i, personIds) {
  const m = pick.movie;
  const saved = personIds.every((pid) => isSaved(pid, m.id));
  return `
  <article class="tp" data-open="${i}">
    <div class="tp-bg" style="background-image:url('${m.backdrop || m.poster}')"></div>
    <div class="tp-c">
      <div class="tp-tag">${personIds.length > 1 ? 'Top pick for you both' : 'Top pick for you'}</div>
      <h2>${esc(m.title)}</h2>
      <div class="tp-meta">${pick.match ? `<b class="match">${pick.match}% match</b><i></i>` : ''}${pickMeta(m)}</div>
      <p class="tp-why">${esc(pick.why)}</p>
      ${pick.unavailable ? '<p class="unavail">Not on your services</p>' : ''}
      <div class="tp-acts">
        <a class="btn" href="${stremioUrl(m)}">${S_ICON}Stremio</a>
        <button class="btn ghost ${saved ? 'on' : ''}" data-save="${i}">${I.save(saved)}${saved ? 'Saved' : 'Save'}</button>
        <button class="btn ghost ic" data-open="${i}" aria-label="More about ${esc(m.title)}">${icon('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>')}</button>
      </div>
    </div>
  </article>`;
}
function posterTile(pick, i, personIds) {
  const m = pick.movie;
  const saved = personIds.every((pid) => isSaved(pid, m.id));
  const fresh = !pick._seen;
  pick._seen = true;
  return `<button class="tile ${fresh ? 'fresh' : ''}" data-open="${i}" style="--i:${Math.min(i, 8)}">
    <span class="tile-art">${m.poster ? `<img src="${m.poster}" alt="" loading="lazy">` : ''}${pick.match ? `<span class="badge">${pick.match}%</span>` : ''}${saved ? `<span class="saved-dot">${I.save(true)}</span>` : ''}</span>
    <span class="tile-t">${esc(m.title)}</span><span class="tile-m">${m.year || ''}</span>
  </button>`;
}

/** Posters already on this device, for the full-screen search animation. */
function scanPosters(who) {
  // Only the movies the search is actually built from: Tonight's reference picks, then favorites.
  const urls = [
    ...(state.tab === 'tonight' ? (state.tonight.refs || []).map((r) => r.poster) : []),
    ...who.flatMap((p) => p.favorites.map((f) => f.poster)),
  ];
  return [...new Set(urls.filter(Boolean))].slice(0, 20);
}
function recList(key, params, emptyText, { more = true, railTitle = 'More picks' } = {}) {
  const r = state.recs[key];
  if (!r) return emptyText ? `<div class="empty">${emptyText}</div>` : '';
  const ids = params.personIds;
  const who = ids.map(personById).filter(Boolean);
  if (r.loading && !r.picks.length) return matcher(who, r.t0, scanPosters(who));
  const [top, ...rest] = r.picks;
  return `
    ${r.error ? `<p class="error">${esc(r.error)} <button class="link" data-go>Try again</button></p>` : ''}
    ${top ? heroCard(top, 0, ids) : ''}
    ${rest.length || (more && top) ? `<div class="rail-head"><h3>${railTitle}</h3><span>${r.picks.length}</span></div>
    <div class="rail">${rest.map((pk, i) => posterTile(pk, i + 1, ids)).join('')}
      ${r.loading ? `<div class="tile more-tile loading"><span class="dots"><i></i><i></i><i></i></span><span>Finding more</span></div>`
        : more ? `<button class="tile more-tile" data-more>${icon('<path d="M12 5v14M5 12h14"/>')}<span>More picks</span></button>` : ''}
    </div>` : ''}
    ${!r.loading && !r.picks.length && !r.error ? '<div class="empty">Nothing fit every filter. Loosen one and try again.</div>' : ''}`;
}

/** Full details for one pick, in a tall sheet. */
function castBlock(m) {
  return `${m.castPeople?.length ? `<div class="pk-blk"><h3>Cast</h3><div class="cast-rail">${m.castPeople.map((c) => `
      <a class="person" href="https://www.google.com/search?q=${encodeURIComponent(c.name)}" target="_blank" rel="noopener">
        <span class="ph">${c.photo ? `<img src="${c.photo}" alt="" loading="lazy">` : `<i>${esc(c.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join(''))}</i>`}</span>
        <b>${esc(c.name)}</b>${c.role ? `<small>${esc(c.role)}</small>` : ''}
      </a>`).join('')}</div>${m.directors?.[0] ? `<p class="pk-cast"><span>Directed by ${esc(m.directors[0])}</span></p>` : ''}</div>`
    : m.cast?.length || m.directors?.length ? `<div class="pk-blk"><h3>Cast</h3><p class="pk-cast">${(m.cast || []).slice(0, 4).map(esc).join(', ')}${m.directors?.[0] ? `<br><span>Directed by ${esc(m.directors[0])}</span>` : ''}</p></div>` : ''}`;
}
function openPick(key, i) {
  const r = state.recs[key];
  const pick = r?.picks[i];
  if (!pick) return;
  const ids = currentRecs.params.personIds;
  const m = pick.movie;
  const draw = (root) => {
    const saved = ids.every((pid) => isSaved(pid, m.id));
    const fb = fbOf(pick, ids);
    const panel = root.closest('.sheet-panel');
    const rowsBefore = [...root.querySelectorAll(ROWS)].map((r) => r.scrollLeft);
    const panelTop = panel ? panel.scrollTop : 0;
    root.innerHTML = `
    <div class="pk-bd" style="background-image:url('${m.backdrop || m.poster}')"><button class="pk-x" data-close aria-label="Close">${icon('<path d="M6 6l12 12M18 6 6 18"/>')}</button></div>
    <div class="pk-hd">${m.poster ? `<img src="${m.poster}" alt="">` : ''}<div><h2>${esc(m.title)}</h2><div class="pk-meta">${pick.match ? `<b class="match">${pick.match}% match</b> \u00b7 ` : ''}${pickMeta(m)}</div></div></div>
    <div class="pk-acts">
      <a class="btn" href="${stremioUrl(m)}">${S_ICON}Stremio</a>
      <button class="btn ghost ${saved ? 'on' : ''}" data-psave>${I.save(saved)}${saved ? 'Saved' : 'Save'}</button>
      <a class="btn ghost" href="${googleUrl(m)}" target="_blank" rel="noopener">${G_ICON}Google</a>
    </div>
    <div class="pk-blk"><h3>Why you</h3><p>${esc(pick.why)}</p>
      ${pick.for_each?.length ? `<ul class="for-each">${pick.for_each.map((x) => `<li style="--c:${nameColor(x.person)}"><b>${esc(x.person)}:</b> ${esc(x.reason)}</li>`).join('')}</ul>` : ''}</div>
    ${pick.matched?.length ? `<div class="pk-blk"><h3>Your traits in it</h3><div class="pk-traits">${pick.matched.map((t) => `<span>${esc(t)}</span>`).join('')}</div></div>` : ''}
    ${castBlock(m)}
    ${m.overview ? `<div class="pk-blk"><h3>The story</h3><p class="pk-ov">${esc(m.overview)}</p></div>` : ''}
    <div class="pk-fb">
      <button class="${fb > 0 ? 'on' : ''}" data-pfb="1">${I.up(fb > 0)}More like this</button>
      <button class="${fb < 0 ? 'on' : ''}" data-pfb="-1">${I.down(fb < 0)}Not for me</button>
      <button class="${fb === 2 ? 'on' : ''}" data-pfb="2">${I.heart(fb === 2)}Seen it, loved it</button>
    </div>`;
    root.querySelectorAll(ROWS).forEach((r, i) => { if (rowsBefore[i]) r.scrollLeft = rowsBefore[i]; });
    if (panel && panelTop) panel.scrollTop = panelTop;
    root.onclick = async (e) => {
      if (e.target.closest('[data-psave]')) { await toggleSaved(ids, m, pick); draw(root); return; }
      const b = e.target.closest('[data-pfb]');
      if (b) {
        const v = Number(b.dataset.pfb);
        if (v === 2) await addSeenFavorite(ids, pick); else await giveFeedback(ids, pick, v);
        draw(root);
      }
    };
  };
  openSheet('', draw, 'pick');
  // Picks saved before headshots existed: fetch the cast once, then redraw if the sheet is still this pick.
  if (!m.castPeople && m.id) {
    call('credits', { id: m.id }, 20000).then((res) => {
      if (!res?.cast?.length) return;
      m.castPeople = res.cast;
      persistRecs();
      const body = $('#sheet-body');
      if (!$('#sheet').hidden && $('.sheet-panel.pick') && body.querySelector('.pk-hd h2')?.textContent === m.title) draw(body);
    }).catch(() => {});
  }
}

let currentRecs = null; // { key, params }
function bindRecs(root) {
  root.onclick = async (e) => {
    if (e.target.closest('a')) return;
    if (e.target.closest('[data-more]') && currentRecs) { loadRecs(currentRecs.key, currentRecs.params, true); return; }
    if (e.target.closest('[data-go]') && currentRecs) { loadRecs(currentRecs.key, currentRecs.params); return; }
    const saveBtn = e.target.closest('[data-save]');
    if (saveBtn && currentRecs) {
      const pick = state.recs[currentRecs.key].picks[Number(saveBtn.dataset.save)];
      await toggleSaved(currentRecs.params.personIds, pick.movie, pick);
      return;
    }
    const open = e.target.closest('[data-open]');
    if (open && currentRecs) { openPick(currentRecs.key, Number(open.dataset.open)); return; }
    if (e.target.closest('#to-settings')) openSettings();
  };
}

function bindDiscover(root, p) {
  bindRecs(root);
  const base = root.onclick;
  root.onclick = async (e) => {
    const dv = e.target.closest('[data-dv]');
    if (dv) { state.discoverView = dv.dataset.dv; transition(render); return; }
    const wl = e.target.closest('[data-wl]');
    if (wl) { openLater(p, wl.dataset.wl); return; }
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
    <p>${later ? (saved.length ? `${saved.length} saved. Tap one for details.` : 'Save picks to watch later.') : p.fingerprint ? esc(p.fingerprint.tagline || p.fingerprint.headline) : 'Pick favorites on Taste first.'}</p></header>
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
  const tile = (w, i) => `
    <button class="wl-tile" data-wl="${w.id}" style="--i:${Math.min(i, 12)}">
      <span class="tile-art">${w.poster ? `<img src="${w.poster}" alt="" loading="lazy">` : `<span class="noimg">${esc(w.title)}</span>`}${w.runtime ? `<span class="badge">${fmtRuntime(w.runtime)}</span>` : ''}</span>
      <span class="tile-t">${esc(w.title)}</span><span class="tile-m">${w.year ?? ''}</span>
    </button>`;
  return `
    ${saved.length ? `<div class="wl-grid">${saved.map(tile).join('')}</div>`
      : `<div class="empty">Nothing saved yet. Tap <b>Save</b> on any pick.</div>`}
    ${liked.length ? `<div class="rail-head"><h3>You liked these</h3><span>Tap to save</span></div>
      <div class="rail">${liked.map((f) => `
        <button class="tile" data-save-liked="${f.id}">
          <span class="tile-art">${f.poster ? `<img src="${f.poster}" alt="" loading="lazy">` : ''}<span class="badge">+ Save</span></span>
          <span class="tile-t">${esc(f.title)}</span>
        </button>`).join('')}</div>` : ''}`;
}

async function markWatched(p, w) {
  if (!p.favorites.some((f) => f.id === w.id) && p.favorites.length < MAX_FAVS) await toggleFavorite(p, w);
  await F.updateDoc(personRef(p.id), { [`watchlist.${w.id}`]: F.deleteField() });
  delete p.watchlist[w.id];
  toast('Added to favorites. Your taste will learn from it.');
  render();
}

function openLater(p, id) {
  const w = p.watchlist?.[id];
  if (!w) return;
  const draw = (root) => {
    root.innerHTML = `
    <div class="pk-bd" style="background-image:url('${w.backdrop || w.poster || ''}')"><button class="pk-x" data-close aria-label="Close">${icon('<path d="M6 6l12 12M18 6 6 18"/>')}</button></div>
    <div class="pk-hd">${w.poster ? `<img src="${w.poster}" alt="">` : ''}<div><h2>${esc(w.title)}</h2><div class="pk-meta">${pickMeta(w)}</div></div></div>
    <div class="pk-acts">
      <a class="btn" href="${stremioUrl(w)}">${S_ICON}Stremio</a>
      <a class="btn ghost" href="${googleUrl(w)}" target="_blank" rel="noopener">${G_ICON}Google</a>
    </div>
    ${w.why ? `<div class="pk-blk"><h3>Why you saved it</h3><p>${esc(w.why)}</p></div>` : ''}
    ${w.matched?.length ? `<div class="pk-blk"><h3>Your traits in it</h3><div class="pk-traits">${w.matched.map((t) => `<span>${esc(t)}</span>`).join('')}</div></div>` : ''}
    ${castBlock({ ...w, directors: w.director ? [w.director] : [] })}
    ${w.overview ? `<div class="pk-blk"><h3>The story</h3><p class="pk-ov">${esc(w.overview)}</p></div>` : ''}
    <div class="pk-fb wl-fb">
      <button data-lwatched>${I.heart(false)}Watched it, loved it</button>
      <button data-lremove>Remove from list</button>
    </div>`;
    $('[data-lwatched]', root).onclick = async () => { closeSheet(); await markWatched(p, w); };
    $('[data-lremove]', root).onclick = async () => { closeSheet(); await toggleSaved([p.id], w); };
  };
  openSheet('', draw, 'pick');
  // Older saves lack the backdrop, story and headshots: fetch once and keep them on the entry.
  if (!w.castPeople || !w.backdrop) {
    call('credits', { id: w.id }, 20000).then(async (res) => {
      Object.assign(w, { castPeople: res.cast || [], backdrop: res.backdrop || w.backdrop || null, overview: w.overview || res.overview || '', genres: w.genres?.length ? w.genres : (res.genres || []).slice(0, 2), runtime: w.runtime || res.runtime || null });
      const body = $('#sheet-body');
      if (!$('#sheet').hidden && body.querySelector('.pk-hd h2')?.textContent === w.title) draw(body);
      await F.updateDoc(personRef(p.id), { [`watchlist.${w.id}`]: w }).catch(() => {});
    }).catch(() => {});
  }
}

// Shared pickers (Tonight and live Together)
function moodGrid(sel) {
  return `<div class="mood-grid">${MOODS.map(([k, v, sub, g]) => `<button class="mood ${sel.includes(k) ? 'on' : ''}" data-mood="${k}" style="--g:${g}"><span>${v}</span>${sel.includes(k) ? `<i class="ord">${sel.indexOf(k) + 1}</i>` : ''}</button>`).join('')}</div>`;
}
function themeChips(sel) {
  return THEME_GROUPS.map((grp) => `<div class="sublabel">${grp}</div><div class="chips">${THEMES.filter((t) => t[2] === grp).map(([k, n]) => `<button class="chip ${sel.includes(k) ? 'on' : ''}" data-tth="${k}">${n}</button>`).join('')}</div>`).join('');
}
function genreChips(sel) {
  return `<div class="chips">${GENRE_LIST.map(([, n]) => `<button class="chip ${sel.includes(n) ? 'on' : ''}" data-tg="${esc(n)}">${gLabel(n)}</button>`).join('')}</div>`;
}
function refPicker(refs) {
  return `<div class="refs" data-refs>
    ${refs.length ? `<div class="ref-chips">${refs.map((r) => `<button class="ref" data-unref="${r.id}" aria-label="Remove ${esc(r.title)}">${r.poster ? `<img src="${r.poster}" alt="">` : ''}<span>${esc(r.title)}</span><i>×</i></button>`).join('')}</div>` : ''}
    ${refs.length < MAX_REFS ? `<div class="search"><input type="search" data-refq placeholder="${refs.length ? 'Add another' : 'Search a movie'}" autocomplete="off" enterkeyhint="search"><div class="ac" data-refac hidden></div></div>` : ''}
  </div>`;
}
/** Toggle helpers return the new list, or null when the cap is hit. */
function toggleIn(list, k, max, what) {
  if (list.includes(k)) return list.filter((x) => x !== k);
  if (list.length >= max) { toast(`Up to ${max} ${what}`); return null; }
  return [...list, k];
}
/** Wires mood cards, genre chips and the reference search inside root to get()/set(patch). */
const MAX_ACTORS = 10;
const actorCache = new Map();
function searchActors(term) {
  const k = term.toLowerCase();
  if (!actorCache.has(k)) actorCache.set(k, call('actors', { q: term }).then((r) => r.results).catch((e) => { actorCache.delete(k); throw e; }));
  return actorCache.get(k);
}
function actorPicker(actors) {
  return `<div class="refs" data-actors>
    ${actors.length ? `<div class="actor-chips">${actors.map((a) => `<button class="actor-chip" data-unactor="${a.id}" aria-label="Remove ${esc(a.name)}"><span class="ph">${a.photo ? `<img src="${a.photo}" alt="">` : `<i>${esc(a.name[0] || '')}</i>`}</span><b>${esc(a.name)}</b><em>\u00d7</em></button>`).join('')}</div>` : ''}
    ${actors.length < MAX_ACTORS ? `<div class="search"><input type="search" data-actq placeholder="${actors.length ? 'Add another actor' : 'Search an actor'}" autocomplete="off" enterkeyhint="search"><div class="ac" data-actac hidden></div></div>` : ''}
  </div>`;
}
function bindActors(root, get, set) {
  const q = $('[data-actq]', root);
  const ac = $('[data-actac]', root);
  if (q) {
    q.addEventListener('input', debounce(async () => {
      const term = q.value.trim();
      if (term.length < 2) { ac.hidden = true; return; }
      try {
        const results = await searchActors(term);
        if (q.value.trim() !== term) return;
        ac.innerHTML = results.length ? results.map((a) => `
          <button class="ac-row" data-pickactor='${esc(JSON.stringify(a))}'>
            ${a.photo ? `<img class="face" src="${a.photo}" alt="">` : '<span class="noimg face"></span>'}
            <span><b>${esc(a.name)}</b> <small>${esc(a.known || '')}</small></span><span class="add">+</span>
          </button>`).join('') : '<div class="muted pad">No matches</div>';
        ac.hidden = false;
      } catch (err) { toast(friendlyError(err)); }
    }, 220));
  }
  return (e) => {
    const un = e.target.closest('[data-unactor]');
    if (un) { set({ actors: (get().actors || []).filter((a) => a.id !== Number(un.dataset.unactor)) }); return true; }
    const pa = e.target.closest('[data-pickactor]');
    if (pa) {
      const a = JSON.parse(pa.dataset.pickactor);
      const list = get().actors || [];
      if (ac) ac.hidden = true;
      if (q) { q.value = ''; q.blur(); }
      if (!list.some((x) => x.id === a.id)) set({ actors: [...list, a].slice(0, MAX_ACTORS) });
      return true;
    }
    return false;
  };
}
function bindPickers(root, get, set) {
  const box = $('[data-refs]', root);
  const q = box && $('[data-refq]', box);
  const ac = box && $('[data-refac]', box);
  if (q) {
    q.addEventListener('input', debounce(async () => {
      const term = q.value.trim();
      if (term.length < 2) { ac.hidden = true; return; }
      try {
        const results = await searchMovies(term);
        if (q.value.trim() !== term) return;
        ac.innerHTML = results.length ? results.map((m) => `
          <button class="ac-row" data-pickref='${esc(JSON.stringify({ id: m.id, title: m.title, year: m.year, poster: m.poster }))}'>
            ${m.poster ? `<img src="${m.poster}" alt="">` : '<span class="noimg"></span>'}
            <span><b>${esc(m.title)}</b> <small>${m.year ?? ''}</small></span><span class="add">+</span>
          </button>`).join('') : '<div class="muted pad">No matches</div>';
        ac.hidden = false;
      } catch (err) { toast(friendlyError(err)); }
    }, 220));
  }
  return (e) => {
    const m = e.target.closest('[data-mood]');
    if (m) { const next = toggleIn(get().moods || [], m.dataset.mood, MAX_MOODS, 'moods'); if (next) set({ moods: next }); return true; }
    const g = e.target.closest('[data-tg]');
    if (g) { const next = toggleIn(get().genres || [], g.dataset.tg, MAX_GENRES, 'genres'); if (next) set({ genres: next }); return true; }
    const th = e.target.closest('[data-tth]');
    if (th) { const next = toggleIn(get().themes || [], th.dataset.tth, MAX_THEMES, 'story types'); if (next) set({ themes: next }); return true; }
    const un = e.target.closest('[data-unref]');
    if (un) { set({ refs: (get().refs || []).filter((r) => r.id !== Number(un.dataset.unref)) }); return true; }
    const pr = e.target.closest('[data-pickref]');
    if (pr) {
      const r = JSON.parse(pr.dataset.pickref);
      const refs = get().refs || [];
      if (ac) ac.hidden = true;
      if (q) { q.value = ''; q.blur(); }
      if (!refs.some((x) => x.id === r.id)) set({ refs: [...refs, r].slice(0, MAX_REFS) });
      return true;
    }
    return false;
  };
}
function formula(t) {
  const parts = [
    ...t.moods.map((k) => `<span class="f mood-f">${esc(MOODS.find((m) => m[0] === k)[1])}</span>`),
    ...t.genres.map((g) => `<span class="f genre-f">${gLabel(g)}</span>`),
    ...(t.themes || []).map((k) => `<span class="f theme-f">${esc(themeLabel(k))}</span>`),
    ...t.refs.map((r) => `<span class="f ref-f">like ${esc(r.title)}</span>`),
  ];
  const extra = [
    t.eras.length ? t.eras.map((e) => (e === 'classic' ? 'pre-\u201980' : `\u2019${e}`)).join('/') : '',
    t.maxRuntime ? `< ${t.maxRuntime} min` : '',
    t.discovery === 'gems' ? 'hidden gems' : t.discovery === 'popular' ? 'crowd-pleasers' : '',
  ].filter(Boolean).map((x) => `<span class="f soft">${x}</span>`);
  return [...parts, ...extra].join('<b class="plus">+</b>');
}
const searchSummary = (s) => [...s.moods.map((k) => MOODS.find((m) => m[0] === k)?.[1]), ...s.genres.map(gLabel), ...(s.themes || []).map(themeLabel), ...s.refs.map((r) => `like ${r.title}`), ...(s.actors || []).map((a) => a.name)].filter(Boolean).join(' + ') || 'Anything good';
const SEARCH_FIELDS = ['actors', 'actorMode', 'moods', 'genres', 'themes', 'refs', 'eras', 'discovery', 'nudity', 'maxRuntime', 'useServices'];
// Firestore hands maps back with sorted keys, so compare with a key-order-proof stringify.
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort()) : x));
const blank = (v) => (v == null || v === '' || (Array.isArray(v) && !v.length) ? null : v); // older saved searches have no themes
const sameSearch = (a, b) => SEARCH_FIELDS.every((k) => canon(blank(a[k])) === canon(blank(b[k])));

// Tonight: build an "I'm in this kind of mood" search, save it, rerun it.
function tonightParams(t) {
  return { useTaste: state.useTaste, personIds: t.who, moods: t.moods, genres: t.genres, themes: t.themes || [], refs: t.refs.map((r) => ({ id: r.id, title: r.title, year: r.year })), actors: (t.actors || []).map((a) => ({ id: a.id, name: a.name })), actorMode: (t.actors || []).length ? t.actorMode || 'in' : null, eras: t.eras, discovery: t.discovery || null, maxRuntime: t.maxRuntime || null, useServices: t.useServices };
}
// ---------- Face-off: pick a genre, then ten rounds of this-or-that ----------
const DUEL_ROUNDS = 10;
const DUEL_GENRES = [
  [0, 'Surprise me', '#7c5cff', '#22d3ee'], [28, 'Action', '#ff3d81', '#ff8a3d'], [35, 'Comedy', '#fbbf24', '#f472b6'],
  [18, 'Drama', '#6d5cff', '#c084fc'], [53, 'Thriller', '#0ea5e9', '#1e1b4b'], [80, 'Crime', '#ef4444', '#1f1235'],
  [878, 'Sci-Fi', '#22d3ee', '#3b2bff'], [27, 'Horror', '#7f1d1d', '#09090b'], [10749, 'Romance', '#f472b6', '#be185d'],
  [12, 'Adventure', '#10b981', '#0e7490'], [9648, 'Mystery', '#4338ca', '#0f172a'], [16, 'Animation', '#f59e0b', '#22d3ee'],
  [14, 'Fantasy', '#a855f7', '#14b8a6'],
];
state.duel = (() => {
  try {
    const d = JSON.parse(localStorage.getItem('kindred.duel') || 'null');
    if (d && d.phase === 'done' && state.recs[d.key]) return d;
  } catch { /* ignore */ }
  return { phase: 'genre' };
})();
function saveDuel() {
  const d = state.duel;
  if (d.phase === 'done') localStorage.setItem('kindred.duel', JSON.stringify(d));
  else localStorage.removeItem('kindred.duel');
}
const duelMovie = (m) => ({ id: m.id, title: m.title, year: m.year, poster: m.poster });
const preloadPosters = (ms) => ms.forEach((m) => { if (m && m.poster) new Image().src = m.poster; });

async function startDuel(genre, theme = null) {
  const d = state.duel = { phase: 'loading', genre, theme, round: 0, choices: [], pool: [] };
  saveDuel();
  render();
  try {
    // English-language films only, well known enough to have an opinion on.
    const pages = await Promise.all([1, 2, 3].map((page) => call('starter', { page, genre: theme ? undefined : genre || undefined, theme: theme || undefined, lang: 'en' }).then((r) => r.results).catch(() => [])));
    const seen = new Set();
    const pool = pages.flat().filter((m) => m && m.poster && !seen.has(m.id) && seen.add(m.id));
    if (pool.length < 4) throw new Error('Couldn\u2019t find enough movies. Try another genre.');
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    if (state.duel !== d) return;
    d.pool = pool;
    d.pair = [pool.shift(), pool.shift()];
    d.phase = 'play';
    preloadPosters(pool.slice(0, 4));
  } catch (e) {
    if (state.duel !== d) return;
    state.duel = { phase: 'genre' };
    toast(e.message && !e.code ? e.message : friendlyError(e));
  }
  render();
}

function duelChoose(idx) {
  const d = state.duel;
  if (d.phase !== 'play' || d.busy) return;
  d.busy = true;
  d.choices.push({ win: duelMovie(d.pair[idx]), lose: duelMovie(d.pair[1 - idx]) });
  const stage = $('.duel-stage');
  if (stage) {
    stage.classList.add(`chose-${idx}`);
    const bar = stage.querySelectorAll('.duel-prog i')[d.round];
    if (bar) bar.className = 'done';
  }
  if (navigator.vibrate) navigator.vibrate(12);
  setTimeout(() => {
    d.busy = false;
    d.round += 1;
    if (d.round >= DUEL_ROUNDS || d.pool.length < 2) finishDuel();
    else nextPair(d);
  }, 560);
}
function nextPair(d) {
  d.pair = [d.pool.shift(), d.pool.shift()];
  preloadPosters(d.pool.slice(0, 4));
  render();
}
function duelSkip() {
  const d = state.duel;
  if (d.phase !== 'play' || d.busy) return;
  if (d.pool.length < 2) { toast('No more pairs'); return; }
  nextPair(d);
}
function finishDuel() {
  const d = state.duel;
  const p = active();
  const params = { useTaste: state.useTaste, personIds: [p.id], duel: d.choices.map(({ win, lose }) => ({ win: { id: win.id, title: win.title, year: win.year }, lose: { id: lose.id, title: lose.title, year: lose.year } })) };
  const g = DUEL_GENRES.find(([id]) => id === d.genre);
  if (d.theme) params.themes = [d.theme];
  else if (d.genre && g) params.genres = [GENRE_LIST.find(([id]) => id === d.genre)[1]];
  const key = `duel:${Date.now()}`;
  state.duel = { phase: 'done', genre: d.genre, theme: d.theme, genreName: d.theme ? themeLabel(d.theme) : d.genre && g ? g[1] : '', key, params, winners: d.choices.map((c) => c.win) };
  saveDuel();
  window.scrollTo({ top: 0 });
  loadRecs(key, params);
}

function duelSide(m, i) {
  return `<div class="duel-side s${i}" data-side="${i}" role="button" tabindex="0" aria-label="Pick ${esc(m.title)}">
    <span class="duel-bg" style="background-image:url('${esc(m.poster)}')"></span>
    <span class="duel-card"><img src="${esc(m.poster)}" alt="" draggable="false">
      <span class="duel-tag yes">THIS ONE</span><span class="duel-tag no">NOPE</span>
      <span class="duel-meta"><b>${esc(m.title)}</b><small>${m.year || ''}${m.rating ? ` \u00b7 \u2605 ${m.rating}` : ''}</small></span></span>
  </div>`;
}

function viewDuel() {
  const d = state.duel;
  if (d.phase === 'loading') return `<section class="duel-stage loading"><div class="duel-load"><span class="shuffle" aria-hidden="true"><i></i><i></i></span><b>Lining up contenders</b></div></section>`;
  if (d.phase === 'play') {
    const [a, b] = d.pair;
    return `<section class="duel-stage">
      <div class="duel-top">
        <button class="duel-x" data-dquit aria-label="Quit face-off"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
        <div class="duel-prog">${Array.from({ length: DUEL_ROUNDS }, (_, i) => `<i class="${i < d.round ? 'done' : i === d.round ? 'now' : ''}"></i>`).join('')}</div>
        <span class="duel-count">${d.round + 1}<small>/${DUEL_ROUNDS}</small></span>
      </div>
      ${duelSide(a, 0)}${duelSide(b, 1)}
      <button class="duel-vs" data-dskip aria-label="Skip this pair"><b>VS</b><small>skip</small></button>
      ${d.round === 0 ? '<p class="duel-hint">Tap the one you\u2019d rather watch. Or swipe.</p>' : ''}
    </section>`;
  }
  if (d.phase === 'done') {
    currentRecs = { key: d.key, params: d.params };
    return `<section class="duel-done">
      <header class="section-head reveal"><h1>Your <em>face-off</em> picks</h1><p>${d.genreName ? `${esc(d.genreName)}, ` : ''}read from what won.</p></header>
      <div class="duel-winners" aria-label="Your winners">${d.winners.map((m, i) => `<img src="${esc(m.poster)}" alt="${esc(m.title)}" style="--i:${i}">`).join('')}</div>
      ${recList(d.key, d.params, '', { more: true })}
      ${state.recs[d.key] && state.recs[d.key].loading && !state.recs[d.key].picks.length ? '' : `<div class="duel-again"><button class="btn ghost flex" data-dnew>New genre</button><button class="btn flex" data-dagain>Play again</button></div>`}
    </section>`;
  }
  return `<section class="duel-pick">
    <header class="section-head reveal"><h1>Face<em>-off</em></h1><p>Pick a genre or a story type. Choose between two movies, ten times. We\u2019ll read the pattern.</p></header>
    ${tasteToggle([active()?.id].filter(Boolean))}
    <div class="label">Genre</div>
    <div class="duel-genres">${DUEL_GENRES.map(([id, name, a, b], i) => `<button class="dg ${id ? '' : 'wide'}" data-dg="${id}" style="--a:${a};--b:${b};--i:${i}"><span>${name}</span>${id ? '' : '<small>Any genre</small>'}</button>`).join('')}</div>
    ${THEME_GROUPS.map((grp) => `<div class="label">${grp}</div>
    <div class="duel-themes">${THEMES.filter((t) => t[2] === grp).map(([k, n], i) => `<button class="dt" data-dth="${k}" style="--i:${i}">${n}</button>`).join('')}</div>`).join('')}
  </section>`;
}

function bindDuel(root) {
  const d = state.duel;
  let recClick = null;
  if (d.phase === 'done') { bindRecs(root); recClick = root.onclick; }
  root.onclick = (e) => {
    const g = e.target.closest('[data-dg]');
    if (g) { startDuel(Number(g.dataset.dg)); return; }
    const th = e.target.closest('[data-dth]');
    if (th) { startDuel(0, th.dataset.dth); return; }
    if (e.target.closest('[data-dquit]')) { state.duel = { phase: 'genre' }; saveDuel(); render(); return; }
    if (e.target.closest('[data-dskip]')) { duelSkip(); return; }
    if (e.target.closest('[data-dnew]')) { state.duel = { phase: 'genre' }; saveDuel(); transition(() => { render(); window.scrollTo({ top: 0 }); }); return; }
    if (e.target.closest('[data-dagain]')) { startDuel(d.genre, d.theme); return; }
    if (recClick) recClick(e);
  };
  if (d.phase === 'play') root.querySelectorAll('.duel-side').forEach(bindDuelSide);
}

/** Tap to pick; drag right to pick this one, left to pick the other. */
function bindDuelSide(el) {
  const idx = Number(el.dataset.side);
  const card = el.querySelector('.duel-card');
  let x0 = null, y0 = 0, dx = 0, dy = 0;
  el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); duelChoose(idx); } };
  el.onpointerdown = (e) => { if (state.duel.busy) return; x0 = e.clientX; y0 = e.clientY; dx = dy = 0; el.setPointerCapture(e.pointerId); el.classList.add('drag'); };
  el.onpointermove = (e) => {
    if (x0 == null) return;
    dx = e.clientX - x0; dy = e.clientY - y0;
    card.style.transform = `translate(${dx}px, ${dy * 0.15}px) rotate(${dx / 22}deg)`;
    card.style.setProperty('--yes', Math.max(0, Math.min(1, dx / 110)));
    card.style.setProperty('--no', Math.max(0, Math.min(1, -dx / 110)));
  };
  const end = (e) => {
    if (x0 == null) return;
    x0 = null;
    el.classList.remove('drag');
    card.style.transform = '';
    card.style.removeProperty('--yes'); card.style.removeProperty('--no');
    if (e.type === 'pointercancel') return;
    if (Math.abs(dx) < 10 && Math.abs(dy) < 10) duelChoose(idx);
    else if (dx > 90) duelChoose(idx);
    else if (dx < -90) duelChoose(1 - idx);
  };
  el.onpointerup = end;
  el.onpointercancel = end;
}

// ---------- Tonight: start from a vibe or build your own, then results on their own screen ----------
const TMDB_POSTER = (f) => `https://image.tmdb.org/t/p/w342/${f}`;
const VIBES = [
  ['Smart & talky', 'Deals, rooms, sharp lines', { moods: ['smart'] }, ['xNXYXJ3XNC9o5wxDF2ImZ9b2es.jpg', 'm5x8D0bZ3eKqIVWZ5y7TnZ2oTVg.jpg', 'hhkW4yVIGo8Bee3UITKvqOvhNMG.jpg']],
  ['Fast & funny', 'Comedies that never sit still', { moods: ['fast', 'funny'] }, ['ek8e8txUyUwd2BNqj6lFEerJfbq.jpg', 'clq4So9spa9cXk3MZy2iMdqkxP2.jpg', '8v3Sqv9UcIUC4ebmpKWROqPBINZ.jpg']],
  ['Edge of my seat', 'Pulse up, no breathers', { moods: ['tense'] }, ['uhviyknTT5cEQXbn6vWIqfM4vGm.jpg', 'lz8vNyXeidqqOdJW9ZjnDAMb5Vr.jpg', 'umSVjVdbVwtx5ryCA2QXL44Durm.jpg']],
  ['Dark & gritty', 'Morally grey, all teeth', { moods: ['dark'] }, ['191nKfP0ehp3uIvWqgPbFmI4lv9.jpg', '6d5XOczc226jECq0LIX0siKtgHR.jpg', 'j9HrX8f7GbZQm1BrBiR40uFQZSb.jpg']],
  ['Mind-bending', 'Pay attention', { moods: ['mind', 'twisty'] }, ['ljsZTbVsrQSqZgWeep2B1QiDKuh.jpg', 'pEzNVQfdzYDzVK0XqxERIw2x2se.jpg', 'nzlv62aC0octS5AklAiWpXLX9Z0.jpg']],
  ['Feel-good', 'You\u2019ll leave smiling', { themes: ['feelgood'] }, ['zXLXaepIBvFVLU25DH3wv4IPSbe.jpg', '1OJ9vkD5xPt3skC6KguyXAgagRZ.jpg', '2FC9L9MrjBoGHYjYZjdWQdopVYb.jpg']],
  ['Date night', 'Romantic and actually funny', { moods: ['romantic', 'funny'] }, ['rFOiFUhTMtDetqCGClC9PIgnC1P.jpg', 'p4RafgAPk558muOjnBMHhMArjS2.jpg', 'ls6zswrOZVhCXQBh96DlbnLBajM.jpg']],
];
const moodLabel = (k) => MOODS.find((m) => m[0] === k)?.[1] || k;
function filterSummary(t) {
  return [
    t.eras.length ? t.eras.map((e) => (e === 'classic' ? 'pre-\u201980' : `\u2019${e}`)).join(', ') : '',
    t.maxRuntime ? `under ${t.maxRuntime} min` : '',
    t.discovery === 'gems' ? 'hidden gems' : t.discovery === 'popular' ? 'crowd-pleasers' : '',
    t.useServices && (state.settings.services || []).length ? 'my services' : '',
  ].filter(Boolean);
}
const pillList = (vals, ph) => (vals.length ? vals.map((v) => `<span class="pill on">${esc(v)}</span>`).join('') : `<span class="ph">${ph}</span>`);

function viewTonight() {
  const t = state.tonight;
  if (!t.who.length && active()) t.who = [active().id];
  t.who = t.who.filter(personById);
  const params = tonightParams(t);
  const key = `tonight:${JSON.stringify(params)}`;
  currentRecs = { key, params };
  const searches = state.settings.searches || [];
  const savedNow = t.savedId && searches.find((s) => s.id === t.savedId);
  const dirty = !savedNow || !sameSearch(savedNow, t);
  if (state.tonightView === 'results') {
    if (!state.recs[key]) queueMicrotask(() => { if (!state.recs[key]) loadRecs(key, params); });
    return `
    <section class="results">
      <div class="res-top">
        <button class="back" data-back aria-label="Back to Tonight">${icon('<path d="M15 5l-7 7 7 7"/>')}<span>${esc(savedNow ? savedNow.name : searchSummary(t))}</span></button>
        <span class="res-acts"><button class="res-save ${!dirty ? 'on' : ''}" data-savesearch ${!dirty ? 'disabled' : ''}>${!dirty ? 'Saved' : savedNow ? 'Update' : 'Save'}</button><button class="res-save res-new" data-new>${icon('<path d="M12 5v14M5 12h14"/>')}New search</button></span>
      </div>
      ${recList(key, params, '', { railTitle: 'More for this mood' })}
    </section>`;
  }
  const hasInput = t.moods.length || t.genres.length || (t.themes || []).length || t.refs.length || (t.actors || []).length;
  const allReady = t.who.length && (hasInput || (state.useTaste && t.who.map(personById).some((p) => p.fingerprint)));
  const rows = [
    state.people.length > 1 && ['who', 'Watching', pillList(t.who.map((id) => personById(id)?.name).filter(Boolean), 'Pick who\u2019s watching')],
    ['mood', 'Mood', pillList(t.moods.map(moodLabel), 'Any mood')],
    ['genre', 'Genre', pillList(t.genres.map(gLabel), 'Any genre')],
    ['story', 'Story', pillList((t.themes || []).map(themeLabel), 'Revenge, heists, bromance\u2026')],
    ['refs', 'Like these', pillList(t.refs.map((r) => r.title), 'Add a movie')],
    ['actors', 'Actors', pillList((t.actors || []).length ? [...t.actors.map((a) => a.name), t.actorMode === 'vibe' ? 'their vibe' : 'in it'] : [], 'Pick actors')],
    ['filters', 'Filters', pillList(filterSummary(t), 'Era, length, services')],
  ].filter(Boolean);
  return `
  <section class="tonight">
    <header class="page-head"><h1>Tonight</h1><p>Start from a vibe or build your own.</p></header>
    ${tasteToggle(t.who)}
    ${searches.length ? `<div class="saved-pills">${searches.map((s) => `<span class="sp ${t.savedId === s.id ? 'on' : ''}"><button data-saved="${s.id}">\u2605 ${esc(s.name)}</button>${t.savedId === s.id ? `<button class="x" data-delsaved="${s.id}" aria-label="Delete ${esc(s.name)}">\u00d7</button>` : ''}</span>`).join('')}</div>` : ''}
    <div class="vibes" role="list">${VIBES.map(([name, sub, , posters], i) => `
      <button class="vibe" data-vibe="${i}" role="listitem" style="--i:${i}">
        <span class="vibe-art">${posters.map((f) => `<img src="${TMDB_POSTER(f)}" alt="" loading="lazy">`).join('')}</span>
        <b>${name}</b><small>${sub}</small>
      </button>`).join('')}</div>
    <div class="b-head"><h2>Build your own</h2>${hasInput || filterSummary(t).length || t.savedId ? `<button class="res-save res-new" data-new>${icon('<path d="M12 5v14M5 12h14"/>')}New search</button>` : ''}</div>
    <div class="b-rows">${rows.map(([k, label, vals]) => `<button class="b-row" data-sheet="${k}"><span class="k">${label}</span><span class="v">${vals}</span><span class="chev" aria-hidden="true">${icon('<path d="M9 5l7 7-7 7"/>')}</span></button>`).join('')}</div>
    <div class="go-bar">
      <button class="btn ghost" data-savesearch ${!dirty || !hasInput ? 'disabled' : ''}>${savedNow ? (dirty ? 'Update' : 'Saved') : 'Save'}</button>
      <button class="btn big flex" data-find ${!allReady ? 'disabled' : ''}>${!allReady ? 'Pick a mood to start' : 'Find movies'}</button>
    </div>
  </section>`;
}

const SHEET_TITLES = { actors: 'Actors', who: 'Who\u2019s watching', mood: 'Mood', genre: 'Genre', story: 'Get specific', refs: 'Like these', filters: 'Filters' };
function openBuildSheet(kind) {
  const t = state.tonight;
  const eras = state.settings.includeClassics ? [['classic', 'Pre-\u201980'], ...ERAS] : ERAS;
  const services = state.settings.serviceNames || [];
  const body = () => {
    if (kind === 'who') return `<div class="chips">${state.people.map((p) => `<button class="chip person ${t.who.includes(p.id) ? 'on' : ''}" data-who="${p.id}" style="--c:${p.color}"><span class="dot"></span>${esc(p.name)}</button>`).join('')}</div>`;
    if (kind === 'mood') return `<p class="sheet-sub">Up to ${MAX_MOODS}.</p>${moodGrid(t.moods)}`;
    if (kind === 'genre') return `<p class="sheet-sub">Up to ${MAX_GENRES}.</p>${genreChips(t.genres)}`;
    if (kind === 'story') return `<p class="sheet-sub">Up to ${MAX_THEMES}. Mix with any mood or genre.</p>${themeChips(t.themes || [])}`;
    if (kind === 'refs') return `<p class="sheet-sub">Movies with the feel you want tonight. We match the feel, not the plot.</p>${refPicker(t.refs)}`;
    if (kind === 'actors') return `<div class="seg act-mode">${[['in', 'Movies they\u2019re in'], ['vibe', 'Their vibe']].map(([k, v]) => `<button class="${(t.actorMode || 'in') === k ? 'on' : ''}" data-amode="${k}">${v}</button>`).join('')}</div>
      <p class="sheet-sub">${(t.actorMode || 'in') === 'vibe' ? 'Movies with the feel of their work, with or without them.' : 'Only movies they star in, best fit first.'} Up to ${MAX_ACTORS} actors.</p>${actorPicker(t.actors || [])}`;
    return `
      <div class="label">Era</div>
      <div class="chips">${eras.map(([k, v]) => `<button class="chip ${t.eras.includes(k) ? 'on' : ''}" data-era="${k}">${v}</button>`).join('')}</div>
      <div class="label">Familiar or fresh</div>
      <div class="seg">${DISCOVERY.map(([k, v]) => `<button class="${t.discovery === k ? 'on' : ''}" data-disc="${k}">${v}</button>`).join('')}</div>
      <div class="label">Length</div>
      <div class="seg">${RUNTIMES.map(([k, v]) => `<button class="${t.maxRuntime === k ? 'on' : ''}" data-rt="${k}">${v}</button>`).join('')}</div>
      <div class="label">Streaming</div>
      ${services.length ? `<label class="toggle"><input type="checkbox" id="t-svc" ${t.useServices ? 'checked' : ''}><span></span>Only ${services.length <= 3 ? esc(services.join(', ')) : `my ${services.length} services`}</label> <button class="link small" id="to-settings">Change</button>`
        : '<button class="btn ghost" id="to-settings">Choose your services</button>'}`;
  };
  const draw = (root) => {
    root.innerHTML = `<h2 class="sheet-title">${SHEET_TITLES[kind]}</h2>${body()}<button class="btn big wide sheet-done" data-close>Done</button>`;
    const update = (patch) => { Object.assign(t, patch); render(); draw(root); };
    const picks = bindPickers(root, () => t, update);
    const actorPicks = bindActors(root, () => t, update);
    root.onclick = (e) => {
      if (picks(e) || actorPicks(e)) return;
      const w = e.target.closest('[data-who]');
      if (w) { const id = w.dataset.who; update({ who: t.who.includes(id) ? t.who.filter((x) => x !== id) : [...t.who, id] }); return; }
      const er = e.target.closest('[data-era]');
      if (er) { const k = er.dataset.era; update({ eras: t.eras.includes(k) ? t.eras.filter((x) => x !== k) : [...t.eras, k] }); return; }
      const am = e.target.closest('[data-amode]');
      if (am) { update({ actorMode: am.dataset.amode }); return; }
      const di = e.target.closest('[data-disc]');
      if (di) { update({ discovery: di.dataset.disc }); return; }
      const r = e.target.closest('[data-rt]');
      if (r) { update({ maxRuntime: Number(r.dataset.rt) }); return; }
      if (e.target.closest('#to-settings')) openSettings();
    };
    const svc = $('#t-svc', root);
    if (svc) svc.onchange = () => update({ useServices: svc.checked });
    if (kind === 'refs') setTimeout(() => $('[data-refq]', root)?.focus(), 350);
    if (kind === 'actors' && !(t.actors || []).length) setTimeout(() => $('[data-actq]', root)?.focus(), 350);
  };
  openSheet('', draw);
}

function showTonightResults() {
  state.tonightView = 'results';
  const t = state.tonight;
  const params = tonightParams(t);
  const key = `tonight:${JSON.stringify(params)}`;
  currentRecs = { key, params };
  loadRecs(key, params);
  transition(() => { render(); window.scrollTo({ top: 0 }); });
}
async function writeSearches(list) {
  state.settings.searches = list;
  await F.setDoc(uidRef(), { searches: list }, { merge: true });
}
function saveSearchSheet() {
  const t = state.tonight;
  openSheet(`
    <h2 class="sheet-title">Name this search</h2>
    <form id="ss" class="stack">
      <input id="ss-name" maxlength="32" placeholder="e.g. Friday wind-down" value="${esc(searchSummary(t).slice(0, 32))}" required>
      <button class="btn big">Save</button>
    </form>`, (root) => {
    const input = $('#ss-name', root);
    input.select();
    $('#ss', root).onsubmit = async (e) => {
      e.preventDefault();
      const s = { id: Math.random().toString(36).slice(2, 10), name: input.value.trim(), who: t.who, ...Object.fromEntries(SEARCH_FIELDS.map((k) => [k, t[k]])) };
      t.savedId = s.id;
      closeSheet();
      await writeSearches([s, ...(state.settings.searches || [])].slice(0, 12));
      toast('Saved. Tap it any time to run it again.');
      render();
    };
  });
}
function bindTonight(root) {
  bindRecs(root);
  const t = state.tonight;
  const base = root.onclick;
  root.onclick = async (e) => {
    if (e.target.closest('[data-back]')) { state.tonightView = 'build'; transition(() => { render(); window.scrollTo({ top: 0 }); }); return; }
    const v = e.target.closest('[data-vibe]');
    if (v) {
      const [, , preset] = VIBES[Number(v.dataset.vibe)];
      state.tonight = { ...freshTonight(), who: t.who, useServices: t.useServices, ...structuredClone(preset) };
      showTonightResults();
      return;
    }
    const sh = e.target.closest('[data-sheet]');
    if (sh) { openBuildSheet(sh.dataset.sheet); return; }
    const del = e.target.closest('[data-delsaved]');
    if (del) {
      e.stopPropagation();
      const s = (state.settings.searches || []).find((x) => x.id === del.dataset.delsaved);
      if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = 'Delete?'; del.classList.add('armed'); return; }
      await writeSearches((state.settings.searches || []).filter((x) => x.id !== s.id));
      t.savedId = null;
      toast(`Deleted "${s.name}"`);
      render();
      return;
    }
    if (e.target.closest('[data-new]')) { state.tonight = { ...freshTonight(), who: t.who, useServices: !!(state.settings.services || []).length }; state.tonightView = 'build'; transition(() => { render(); window.scrollTo({ top: 0 }); }); return; }
    const sv = e.target.closest('[data-saved]');
    if (sv) {
      const s = (state.settings.searches || []).find((x) => x.id === sv.dataset.saved);
      if (!s) return;
      state.tonight = { ...freshTonight(), ...s, who: (s.who || []).filter(personById), savedId: s.id };
      showTonightResults();
      return;
    }
    if (e.target.closest('[data-savesearch]')) {
      const cur = (state.settings.searches || []).find((x) => x.id === t.savedId);
      if (cur) {
        await writeSearches(state.settings.searches.map((x) => (x.id === cur.id ? { ...x, who: t.who, ...Object.fromEntries(SEARCH_FIELDS.map((k) => [k, t[k]])) } : x)));
        toast(`Updated "${cur.name}"`);
        render();
      } else saveSearchSheet();
      return;
    }
    if (e.target.closest('[data-find]')) { if (!e.target.closest('[data-find]').disabled) showTonightResults(); return; }
    base(e);
  };
}

// Together, live: each person on their own phone, joined by a short code.
const myUid = () => auth.currentUser?.uid;
const sessRef = (code) => F.doc(db, 'sessions', code);
let liveUnsub = null;
let goRound = null;

function watchSession(code) {
  if (liveUnsub) liveUnsub();
  state.live = { code, doc: null };
  localStorage.setItem('kindred.live', code);
  liveUnsub = F.onSnapshot(sessRef(code), (snap) => {
    const d = snap.exists() ? snap.data() : null;
    if (!d || !d.members?.[myUid()]) { endLive(d ? 'You left the session' : 'That session has ended'); return; }
    const prev = state.live.doc;
    state.live.doc = d;
    const key = `live:${code}:${d.round}`;
    if (d.status === 'done' && state.recs[key]?.doneAt !== d.doneAt) state.recs[key] = { picks: d.picks, loading: false, doneAt: d.doneAt };
    if (d.status === 'done' && prev && prev.status !== 'done' && state.tab !== 'together') toast('Your movie-night picks are ready');
    const ms = Object.values(d.members);
    if (d.status === 'open' && ms.length >= 2 && ms.every((m) => m.ready) && goRound !== `${code}:${d.round}`) {
      goRound = `${code}:${d.round}`;
      call('session', { action: 'go', code }).catch((e) => toast(friendlyError(e), 4000));
    }
    syncMe();
    render();
  }, (err) => endLive(friendlyError(err)));
}
function endLive(msg) {
  if (liveUnsub) liveUnsub();
  liveUnsub = null;
  state.live = { code: null, doc: null };
  localStorage.removeItem('kindred.live');
  if (msg) toast(msg);
  render();
}
/** Keep my entry in step with the active profile (name, favorites count). */
function syncMe() {
  const d = state.live.doc, p = active();
  const me = d?.members?.[myUid()];
  if (!me || !p || d.status !== 'open') return;
  const want = { personId: p.id, name: p.name, favs: p.favorites.length };
  const diff = Object.fromEntries(Object.entries(want).filter(([k, v]) => me[k] !== v));
  if (Object.keys(diff).length) updateMe(diff, false);
}
async function updateMe(patch, rerender = true) {
  const { code, doc } = state.live;
  const me = doc?.members?.[myUid()];
  if (!me) return;
  Object.assign(me, patch); // optimistic
  if (rerender) render();
  const upd = {};
  for (const [k, v] of Object.entries(patch)) upd[`members.${myUid()}.${k}`] = v;
  try { await F.updateDoc(sessRef(code), upd); } catch (e) { toast(friendlyError(e)); }
}
async function sessionAction(action, extra = {}) {
  try { return await call('session', { action, code: state.live.code, ...extra }); } catch (e) { toast(friendlyError(e), 4000); return null; }
}
async function startSession() {
  const p = active();
  state.live.starting = true; render();
  const res = await sessionAction('create', { personId: p.id });
  state.live.starting = false;
  if (res) watchSession(res.code); else render();
}
async function joinSession(code) {
  const p = active();
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 5) { toast('Codes are 5 characters'); return; }
  state.live.starting = true; render();
  const res = await sessionAction('join', { code, personId: p.id });
  state.live.starting = false;
  if (res) watchSession(res.code); else render();
}
async function shareSession() {
  const url = `${location.origin}/#join=${state.live.code}`;
  const text = `Pick a movie with me on Kindred. Code ${state.live.code}`;
  try {
    if (navigator.share) await navigator.share({ title: 'Kindred movie night', text, url });
    else { await navigator.clipboard.writeText(url); toast('Invite link copied'); }
  } catch { /* share sheet closed */ }
}

function podPicks(m) {
  const items = [
    ...(m.moods || []).map((k) => MOODS.find((x) => x[0] === k)?.[1]),
    ...(m.genres || []).map(gLabel),
    ...(m.refs || []).map((r) => `like ${r.title}`),
  ].filter(Boolean);
  return items.length ? `<div class="pod-picks">${items.map((x) => `<span>${esc(x)}</span>`).join('')}</div>` : '';
}
function pod(m, mine) {
  const status = m.ready ? 'Ready' : (m.moods?.length || m.genres?.length || m.refs?.length) ? 'Choosing…' : 'Joined';
  return `<div class="pod ${m.ready ? 'ready' : ''} ${mine ? 'me' : ''}" style="--c:${m.color}">
    <span class="avatar">${esc((m.name || '?')[0].toUpperCase())}</span>
    <b>${esc(m.name)}${mine ? ' <small>(you)</small>' : ''}</b>
    <small class="pod-status">${status}</small>
    ${podPicks(m)}
  </div>`;
}

function viewLobby() {
  const p = active();
  const joinCode = state.pendingJoin;
  if (joinCode && p && !state.live.starting) { state.pendingJoin = null; setTimeout(() => joinSession(joinCode), 0); }
  return `
  <section class="together lobby">
    <header class="section-head reveal"><h1>Movie <em>night</em></h1>
      <p>Two phones, one pick. Each of you chooses, then Kindred finds the overlap.</p></header>
    <div class="lobby-orbs" aria-hidden="true"><span class="a"></span><span class="b"></span></div>
    ${state.live.starting || joinCode ? `<div class="more-wait center"><span class="dots"><i></i><i></i><i></i></span>Connecting</div>` : `
    <button class="btn big wide" data-start>Start movie night</button>
    <div class="or"><span>or join one</span></div>
    <form class="join-row" id="join-form">
      <input id="join-code" maxlength="5" placeholder="CODE" autocomplete="off" autocapitalize="characters" spellcheck="false" inputmode="text">
      <button class="btn">Join</button>
    </form>
    ${state.people.length > 1 ? `<button class="link center-block" data-local>Both on this phone instead</button>` : ''}`}
  </section>`;
}

function viewLive() {
  const d = state.live.doc;
  if (!d) return `<section class="together"><div class="more-wait center"><span class="dots"><i></i><i></i><i></i></span>Connecting</div></section>`;
  const uid = myUid();
  const me = d.members[uid];
  const others = Object.entries(d.members).filter(([k]) => k !== uid).map(([, m]) => m);
  const partner = others[0];
  const p = active();
  const key = `live:${state.live.code}:${d.round}`;
  currentRecs = { key, params: { personIds: [p.id] } };
  const needFavs = p.favorites.length < MIN_FAVS;
  let body = '';
  if (d.status === 'cooking') body = fusion([me, partner], d.cookingAt);
  else if (d.status === 'done') body = `
    <header class="section-head small"><h2>Tonight's <em>picks</em></h2></header>
    ${recList(key, currentRecs.params, '', { more: false })}
    <button class="btn ghost wide" data-reset>New round</button>`;
  else if (d.status === 'error') body = `<p class="error">${esc(d.error || 'Something went wrong.')}</p><button class="btn big wide" data-reset>Try again</button>`;
  else if (me.ready) body = `
    <div class="waiting-ready"><span class="ready-ring" style="--c:${me.color}">✓</span>
      <p>${!partner ? 'You\u2019re ready. Invite someone to start.' : partner.ready ? 'Both ready. Starting…' : `You're ready. Waiting on <b>${esc(partner.name)}</b>…`}</p>
      <button class="link" data-unready>Change my picks</button></div>`;
  else body = `
    <div class="label">Your mood <span class="hint-inline">up to ${MAX_MOODS}</span></div>
    ${moodGrid(me.moods || [])}
    <div class="label">Genre <span class="hint-inline">optional</span></div>
    ${genreChips(me.genres || [])}
    <div class="label">Like these <span class="hint-inline">optional</span></div>
    ${refPicker(me.refs || [])}
    <div class="label">Length</div>
    <div class="seg">${RUNTIMES.map(([k, v]) => `<button class="${(me.maxRuntime || 0) === k ? 'on' : ''}" data-lrt="${k}">${v}</button>`).join('')}</div>
    ${(state.settings.services || []).length ? `<label class="toggle top"><input type="checkbox" id="l-svc" ${me.useServices ? 'checked' : ''}><span></span>Prefer my streaming services</label>` : ''}
    ${needFavs ? `<p class="muted small top">Tip: <button class="link" data-pickfavs>add ${MIN_FAVS} favorites</button> and picks match your taste, not just tonight's mood.</p>` : ''}
    <div class="go-bar"><button class="btn big flex" data-ready ${!needFavs || me.moods?.length || me.genres?.length || me.refs?.length ? '' : 'disabled'}>${!needFavs || me.moods?.length || me.genres?.length || me.refs?.length ? 'I\'m ready' : 'Pick a mood first'}</button></div>`;
  return `
  <section class="together live">
    <div class="sess-bar">
      <button class="code" data-share aria-label="Share invite"><small>Code</small><b>${esc(state.live.code)}</b><span>Invite ↗</span></button>
      <button class="link" data-leave>Leave</button>
    </div>
    <div class="pods ${partner ? 'paired' : ''} ${partner && me.ready && partner.ready ? 'locked' : ''}" style="--a:${me.color};--b:${partner?.color || 'rgba(255,255,255,.2)'}">
      ${pod(me, true)}
      <div class="beam" aria-hidden="true"><i></i></div>
      ${partner ? pod(partner, false) : `<button class="pod empty" data-share><span class="avatar">+</span><b>Invite</b><small class="pod-status">Send code ${esc(state.live.code)}</small></button>`}
    </div>
    ${body}
  </section>`;
}

function bindLive(root) {
  bindRecs(root);
  const base = root.onclick;
  const d = state.live.doc;
  const me = d?.members?.[myUid()];
  const picks = me ? bindPickers(root, () => me, (patch) => updateMe(patch)) : () => false;
  root.onclick = async (e) => {
    if (d?.status === 'open' && !me?.ready && picks(e)) return;
    if (e.target.closest('[data-share]')) { shareSession(); return; }
    if (e.target.closest('[data-leave]')) { const code = state.live.code; endLive(); call('session', { action: 'leave', code }).catch(() => {}); return; }
    if (e.target.closest('[data-reset]')) { goRound = null; sessionAction('reset'); return; }
    if (e.target.closest('[data-ready]')) { updateMe({ ready: true }); return; }
    if (e.target.closest('[data-unready]')) { updateMe({ ready: false }); return; }
    if (e.target.closest('[data-pickfavs]')) { state.pickerOpen = true; go('taste'); return; }
    const lrt = e.target.closest('[data-lrt]');
    if (lrt) { updateMe({ maxRuntime: Number(lrt.dataset.lrt) }); return; }
    base(e);
  };
  const svc = $('#l-svc', root);
  if (svc) svc.onchange = () => updateMe({ useServices: svc.checked });
}

function viewTogether() {
  if (state.togetherLocal) return viewTogetherLocal();
  return state.live.code ? viewLive() : viewLobby();
}
function bindTogether(root) {
  if (state.togetherLocal) return bindTogetherLocal(root);
  if (state.live.code) return bindLive(root);
  root.onclick = (e) => {
    if (e.target.closest('[data-start]')) startSession();
    if (e.target.closest('[data-local]')) { state.togetherLocal = true; transition(render); }
  };
  const form = $('#join-form', root);
  if (form) form.onsubmit = (e) => { e.preventDefault(); joinSession($('#join-code', root).value); };
}

// Together on one phone: blend two profiles that live on this account.
function viewTogetherLocal() {
  if (state.people.length < 2) {
    return `<section><header class="section-head"><h1>Movies you'll <em>both</em> love</h1>
      <p class="muted">Add a second profile on this phone to blend your tastes.</p></header>
      <button class="btn big wide" data-add-person-inline>Add a person</button>
      <button class="link center-block top" data-unlocal>Use two phones instead</button></section>`;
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
    <header class="section-head reveal"><h1>Movies you'll <em>both</em> love</h1><button class="link" data-unlocal>Use two phones instead</button></header>
    ${state.people.length > 2 ? `<div class="chips" id="pair">${state.people.map((p) => `<button class="chip person ${state.together.includes(p.id) ? 'on' : ''}" data-pair="${p.id}" style="--c:${p.color}"><span class="dot"></span>${esc(p.name)}</button>`).join('')}</div>` : ''}
    <div class="venn ${seen ? 'seen' : ''}" style="--a:${a.color};--b:${b.color}">
      <div class="circle a"><b>${esc(a.name)}</b>${a.fingerprint ? `<small>${esc(a.fingerprint.name || a.fingerprint.headline)}</small>` : '<small>Needs favorites</small>'}</div>
      <div class="circle b"><b>${esc(b.name)}</b>${b.fingerprint ? `<small>${esc(b.fingerprint.name || b.fingerprint.headline)}</small>` : '<small>Needs favorites</small>'}</div>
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
function bindTogetherLocal(root) {
  bindRecs(root);
  const base = root.onclick;
  root.onclick = (e) => {
    if (e.target.closest('[data-add-person-inline]')) { promptAddPerson(); return; }
    if (e.target.closest('[data-unlocal]')) { state.togetherLocal = false; transition(render); return; }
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
let providersCache = null;
async function openSettings() {
  const mine = new Set((state.settings.services || []).map(Number));
  const isAnon = auth.currentUser?.isAnonymous;
  openSheet(`
    <h2 class="sheet-title">Your streaming services</h2>
    <p class="muted">Tonight favors what you can play right now.</p>
    <div id="svc" class="svc-grid">${providersCache ? '' : Array.from({ length: 12 }, (_, i) => `<div class="svc ghost-tile" style="animation-delay:${i * 40}ms"></div>`).join('')}</div>
    <button class="btn big wide top" id="svc-save">Save</button>
    <hr>
    <h2 class="sheet-title small">Recommendations</h2>
    <label class="toggle"><input type="checkbox" id="classics" ${state.settings.includeClassics ? 'checked' : ''}><span></span>Include movies before 1980</label>
    <label class="toggle"><input type="checkbox" id="langs" ${state.settings.allLanguages ? 'checked' : ''}><span></span>Include movies not in English</label>
    <hr>
    <h2 class="sheet-title small">Account</h2>
    ${isAnon ? `<p class="muted small">Link Google to keep your profiles on every device.</p><button class="btn ghost wide" id="google">Save with Google</button>`
      : `<p class="muted small">Signed in as ${esc(auth.currentUser?.email || 'you')}.</p><button class="btn ghost wide" id="out">Sign out</button>`}
    ${state.people.length ? `<button class="btn danger wide top" id="del-person">Delete ${esc(active().name)}'s profile</button>` : ''}`,
  async (root) => {
    try {
      providersCache ||= call('providers', { region: state.settings.region || 'US' }).catch((e) => { providersCache = null; throw e; });
      const { providers } = await providersCache;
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
      clearStarters();
      toast(e.target.checked ? 'Classics are back in the mix' : 'Only 1980 and later from now on');
    };
    $('#langs', root).onchange = async (e) => {
      await F.setDoc(uidRef(), { allLanguages: e.target.checked }, { merge: true });
      state.settings.allLanguages = e.target.checked;
      for (const k of Object.keys(state.recs)) delete state.recs[k];
      persistRecs();
      clearStarters();
      toast(e.target.checked ? 'All languages are in the mix' : 'English-language movies only');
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
if (TABS.includes(fromHash)) state.tab = fromHash;
const joinHash = fromHash.match(/^join=([A-Za-z0-9]{5})$/);
if (joinHash) {
  state.tab = 'together';
  if (joinHash[1].toUpperCase() !== state.live.code) { state.pendingJoin = joinHash[1].toUpperCase(); state.live.code = null; }
  history.replaceState(null, '', '#together');
}
$('#live-pill').addEventListener('click', () => go('together'));
// Catch up on renders skipped while someone was typing in a search box.
document.addEventListener('focusout', () => { if (state.deferRender) setTimeout(() => { if (!state.deferRender) return; state.deferRender = false; render(); }, 300); });

try {
  await ready();
  F.onSnapshot(uidRef(), (snap) => {
    const prev = JSON.stringify(state.settings.searches || []);
    state.settings = snap.data() || {};
    if (state.tab === 'tonight' && JSON.stringify(state.settings.searches || []) !== prev) render();
  });
  if (state.live.code) watchSession(state.live.code);
  F.onSnapshot(F.query(peopleCol(), F.orderBy('createdAt')), (snap) => {
    state.people = snap.docs.map((d) => {
      return { id: d.id, favorites: [], feedback: {}, ...d.data() };
    });
    if (!active() && state.people[0]) state.activeId = state.people[0].id;
    if (state.live.doc) syncMe();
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

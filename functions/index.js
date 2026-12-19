'use strict';
// Kindred back end: callable Cloud Functions. API keys live in Secret Manager.

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');
const { defineSecret } = require('firebase-functions/params');
const logger = require('firebase-functions/logger');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

const { makeTmdb, slim, detail } = require('./lib/tmdb');
const { askJSON, MODEL } = require('./lib/claude');
const P = require('./lib/prompts');

initializeApp();
const db = getFirestore();

const TMDB_KEY = defineSecret('TMDB_KEY');
const ANTHROPIC_API_KEY = defineSecret('ANTHROPIC_API_KEY');
// Optional: OMDb key for Rotten Tomatoes / IMDb scores. The value "none" turns ratings off.
const OMDB_KEY = defineSecret('OMDB_KEY');

setGlobalOptions({ region: 'us-central1', maxInstances: 10 });

const DAILY_CLAUDE_LIMIT = 120; // per signed-in user, protects the API bill
const DETAIL_VERSION = 3; // bump when the cached detail shape changes
const MIN_YEAR = 1980; // default floor for recommendations
const DETAIL_TTL_MS = 3 * 24 * 3600 * 1000; // streaming availability changes, so refresh every few days
// TMDB genre ids, for the favorites picker's genre filter.
const GENRE_IDS = { Action: 28, Adventure: 12, Animation: 16, Comedy: 35, Crime: 80, Documentary: 99, Drama: 18, Family: 10751, Fantasy: 14, History: 36, Horror: 27, Music: 10402, Mystery: 9648, Romance: 10749, 'Science Fiction': 878, Thriller: 53, War: 10752, Western: 37 };
// TMDB keyword names behind each story type; ids are looked up once per server instance.
const THEME_KEYWORDS = {
  proving: ['training', 'competition', 'death game', 'military training', 'tournament'],
  rivals: ['rivalry'],
  ticking: ['race against time', 'countdown', 'deadline'],
  onenight: ['one night', 'all night'],
  plan: ['heist', 'con artist', 'scheme'],
  revenge: ['revenge'],
  underdog: ['underdog'],
  outofwater: ['fish out of water'],
  trapped: ['trapped', 'single location'],
  catmouse: ['cat and mouse'],
  bromance: ['bromance', 'male friendship', 'buddy'],
  duo: ['odd couple', 'unlikely friendship', 'buddy cop'],
  family: ['found family'],
  mentor: ['mentor', 'teacher student relationship'],
  genius: ['genius'],
  bleak: ['tragic ending', 'sad ending', 'downbeat ending'],
  bittersweet: ['bittersweet'],
  twist: ['plot twist', 'twist ending'],
  feelgood: ['feel good'],
  think: ['philosophy', 'existentialism'],
  idiots: ['stupidity', 'idiot'],
  raunchy: ['raunchy', 'gross out comedy', 'sex comedy'],
  deadpan: ['deadpan'],
  cringe: ['awkwardness', 'cringe comedy', 'embarrassment'],
  spoof: ['spoof', 'parody'],
  workplace: ['workplace', 'office'],
  darkcomedy: ['dark comedy', 'black comedy'],
  actioncomedy: ['action comedy', 'buddy cop'],
  romcom: ['romantic comedy'],
  quotable: ['cult film', 'cult classic'],
};
const themeIdCache = {};
async function themeKeywordIds(t, key) {
  if (!themeIdCache[key]) {
    themeIdCache[key] = Promise.all(THEME_KEYWORDS[key].map(async (name) => {
      const res = await t.get('/search/keyword', { query: name });
      const hit = (res.results || []).find((k) => k.name.toLowerCase() === name);
      return hit ? hit.id : null;
    })).then((ids) => ids.filter(Boolean)).catch((err) => { delete themeIdCache[key]; throw err; });
  }
  return themeIdCache[key];
}
// Face-off pools for a story type: TMDB keywords are too noisy, so Claude lists films that truly fit,
// each verified on TMDB, cached for everyone in themes/{key}.
const THEME_POOL_VERSION = 1;
async function themePool(uid, key) {
  const ref = db.doc(`themes/${key}`);
  const snap = await ref.get();
  if (snap.exists && snap.get('v') === THEME_POOL_VERSION) return snap.get('movies') || [];
  const { movies } = await claude(uid, {
    system: 'You are a film expert building a quick this-or-that game.',
    user: `List 50 English-language feature films, released 1980 or later, that are clearly and centrally this kind of story:\n${P.THEMES[key]}\nOnly films most adult moviegoers have heard of. Spread them across genres, tones and decades. No duplicates, no sequels of the same series.`,
    schema: P.THEME_POOL_SCHEMA,
    effort: 'low',
  });
  const t = tmdb();
  const found = await mapLimit(movies.slice(0, 60), 8, async (m) => {
    try {
      const res = await t.get('/search/movie', { query: m.title, include_adult: false });
      const want = normTitle(m.title);
      const hit = (res.results || []).find((r) => normTitle(r.title) === want && Math.abs(Number(String(r.release_date || '').slice(0, 4)) - m.year) <= 1);
      return hit && hit.poster_path && (hit.vote_count || 0) >= 200 ? slim(hit) : null;
    } catch { return null; }
  });
  const seen = new Set();
  const list = found.filter((m) => m && !seen.has(m.id) && seen.add(m.id));
  if (list.length >= 20) await ref.set({ v: THEME_POOL_VERSION, movies: list, at: Date.now() });
  return list;
}
const ANALYSIS_VERSION = 1; // bump to re-analyze every movie after a prompt change

const withSecrets = (opts = {}) => ({ secrets: [TMDB_KEY, ANTHROPIC_API_KEY, OMDB_KEY], timeoutSeconds: 540, memory: '512MiB', ...opts });
const tmdb = () => makeTmdb(TMDB_KEY.value());

// ---------- helpers ----------

function requireUser(req) {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Sign in first.');
  return req.auth.uid;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

async function spendClaudeCall(uid, n = 1) {
  const ref = db.doc(`users/${uid}`);
  const day = new Date().toISOString().slice(0, 10);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const usage = (snap.exists && snap.get('usage')) || {};
    const count = usage.day === day ? usage.count || 0 : 0;
    if (count + n > DAILY_CLAUDE_LIMIT) {
      throw new HttpsError('resource-exhausted', 'Daily limit reached. Kindred will be ready again tomorrow.');
    }
    tx.set(ref, { usage: { day, count: count + n } }, { merge: true });
  });
}

async function claude(uid, args) {
  await spendClaudeCall(uid);
  try {
    const t0 = Date.now();
    const out = await askJSON(ANTHROPIC_API_KEY.value(), args);
    // Token counts per call go to the function logs, to see where spend goes.
    const u = askJSON.lastUsage || {};
    const entry = { kind: args.kind || 'other', at: Date.now(), ms: Date.now() - t0, in: u.input_tokens || 0, out: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0 };
    logger.info('claude usage', entry);
    return out;
  } catch (err) {
    logger.error('Claude call failed', err);
    if (err instanceof HttpsError) throw err;
    throw new HttpsError('internal', err.message || 'Claude call failed.');
  }
}

/** Rotten Tomatoes and IMDb scores from OMDb, when an OMDb key is configured. */
async function omdbRatings(imdbId) {
  let key = '';
  try { key = OMDB_KEY.value(); } catch { /* secret not bound to this function */ }
  if (!imdbId || !key || key === 'none') return null;
  try {
    const url = new URL('https://www.omdbapi.com/');
    url.searchParams.set('i', imdbId);
    url.searchParams.set('apikey', key);
    const res = await fetch(url);
    if (!res.ok) return null;
    const j = await res.json();
    if (j.Response === 'False') return null;
    const rt = (j.Ratings || []).find((r) => r.Source === 'Rotten Tomatoes');
    return {
      rt: rt ? Number.parseInt(rt.Value, 10) : null,
      imdb: j.imdbRating && j.imdbRating !== 'N/A' ? Number(j.imdbRating) : null,
    };
  } catch (err) {
    logger.warn('OMDb lookup failed', err.message);
    return null;
  }
}

/** TMDB detail with Firestore cache. */
async function getDetail(id, region = 'US') {
  const ref = db.doc(`movies/${id}`);
  const snap = await ref.get();
  const cached = snap.exists ? snap.data() : null;
  if (cached && cached.detail && cached.detailVersion === DETAIL_VERSION && cached.detailRegion === region && Date.now() - (cached.detailAt || 0) < DETAIL_TTL_MS) {
    return cached.detail;
  }
  const raw = await tmdb().get(`/movie/${id}`, { append_to_response: 'credits,watch/providers' });
  const d = detail(raw, region);
  d.ratings = await omdbRatings(d.imdbId);
  await ref.set({ detail: d, detailAt: Date.now(), detailRegion: region, detailVersion: DETAIL_VERSION }, { merge: true });
  return d;
}

/** Trait analysis, computed once per movie and shared by every user. */
async function getAnalysis(uid, id) {
  const ref = db.doc(`movies/${id}`);
  const fresh = (snap) => snap.exists && snap.get('analysis') && snap.get('analysisVersion') === ANALYSIS_VERSION;

  // Claim the analysis, or wait for whoever already claimed it, so a movie is never analyzed twice.
  for (let attempt = 0; attempt < 60; attempt++) {
    const claimed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (fresh(snap)) return 'done';
      const lock = snap.exists ? snap.get('analyzingAt') || 0 : 0;
      if (Date.now() - lock < 150000) return 'busy';
      tx.set(ref, { analyzingAt: Date.now() }, { merge: true });
      return 'mine';
    });
    if (claimed === 'done') return { detail: await getDetail(id), analysis: (await ref.get()).get('analysis') };
    if (claimed === 'mine') break;
    await new Promise((r) => setTimeout(r, 2500));
  }

  try {
    const d = await getDetail(id);
    const { system, user } = P.analysisPrompt(d);
    const analysis = await claude(uid, { system, user, schema: P.ANALYSIS_SCHEMA, effort: 'medium', kind: 'analyze' });
    await ref.set({ analysis, analysisVersion: ANALYSIS_VERSION, analyzedAt: Date.now(), analyzingAt: 0, model: MODEL }, { merge: true });
    return { detail: d, analysis };
  } catch (err) {
    await ref.set({ analyzingAt: 0 }, { merge: true });
    throw err;
  }
}

const favoritesHash = (favorites) => favorites.map((f) => f.id).sort((a, b) => a - b).join(',');

async function loadPerson(uid, personId) {
  if (typeof personId !== 'string' || !personId) throw new HttpsError('invalid-argument', 'Missing person.');
  const ref = db.doc(`users/${uid}/people/${personId}`);
  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'That profile no longer exists.');
  return { ref, data: { id: personId, favorites: [], feedback: {}, removedTraits: [], ...snap.data() } };
}

async function buildFingerprint(uid, person) {
  const { ref, data } = person;
  const favorites = (data.favorites || []).slice(0, 25);
  if (favorites.length < 3) throw new HttpsError('failed-precondition', 'Add at least 3 favorites first.');

  const analyzed = await mapLimit(favorites, 6, async (f) => ({ ...f, analysis: (await getAnalysis(uid, f.id)).analysis }));
  const fb = Object.values(data.feedback || {});
  const prev = data.fingerprint;
  const pinned = prev ? prev.traits.filter((t) => t.pinned) : [];
  const { system, user } = P.fingerprintPrompt({
    name: data.name || 'this person',
    favorites: analyzed,
    liked: fb.filter((x) => x.v > 0),
    disliked: fb.filter((x) => x.v < 0),
    pinned,
    removed: data.removedTraits || [],
  });
  const fp = await claude(uid, { system, user, schema: P.FINGERPRINT_SCHEMA, effort: 'high', kind: 'fingerprint' });

  // Keep the user's pinned traits exactly as they edited them.
  const pinnedLabels = new Set(pinned.map((t) => t.label.toLowerCase()));
  fp.traits = [...pinned, ...fp.traits.filter((t) => !pinnedLabels.has(t.label.toLowerCase()))];

  await ref.set({
    fingerprint: fp,
    fingerprintHash: favoritesHash(favorites),
    fingerprintFeedbackCount: fb.length,
    fingerprintAt: Date.now(),
  }, { merge: true });
  return fp;
}

/** Fingerprint when there are enough favorites to build one; otherwise go without. */
async function maybeFingerprint(uid, person) {
  if ((person.data.favorites || []).length >= 3) return ensureFingerprint(uid, person);
  person.data.fingerprint = null;
  return person.data;
}

async function ensureFingerprint(uid, person) {
  const d = person.data;
  const stale = !d.fingerprint || d.fingerprintHash !== favoritesHash(d.favorites || []);
  if (stale) d.fingerprint = await buildFingerprint(uid, person);
  return d;
}

const normTitle = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Find the TMDB movie Claude meant. Titles must match; the year may be off by one. */
async function verifyPick(pick, region, englishOnly = false) {
  const t = tmdb();
  const want = normTitle(pick.title);
  const yearOk = (m) => Math.abs(Number(String(m.release_date || '').slice(0, 4)) - pick.year) <= 1;
  const titleOk = (m) => normTitle(m.title) === want || normTitle(m.original_title) === want;
  const res = await t.get('/search/movie', { query: pick.title, include_adult: false });
  const results = res.results || [];
  const hit = results.find((m) => titleOk(m) && yearOk(m))
    || results.find((m) => yearOk(m) && (normTitle(m.title).startsWith(want) || want.startsWith(normTitle(m.title))) && (m.vote_count || 0) > 50);
  if (!hit) return null;
  if (englishOnly && hit.original_language && hit.original_language !== 'en') return null;
  return getDetail(hit.id, region);
}

// ---------- callable endpoints ----------

exports.search = onCall({ secrets: [TMDB_KEY] }, async (req) => {
  requireUser(req);
  const q = String((req.data && req.data.q) || '').trim().slice(0, 80);
  if (q.length < 2) return { results: [] };
  const t = tmdb();
  const [p1, p2] = await Promise.all([1, 2].map((page) => t.get('/search/movie', { query: q, include_adult: false, page }).catch(() => ({ results: [] }))));
  const nq = normTitle(q);
  // Exact title matches first ("Life" finds Life, not It's a Wonderful Life), then titles that start
  // with the query, then everything else; popularity breaks ties within each group.
  const rank = (m) => { const n = normTitle(m.title); return n === nq ? 0 : n.startsWith(nq) ? 1 : 2; };
  const seen = new Set();
  const results = [...(p1.results || []), ...(p2.results || [])]
    .filter((m) => m.release_date && (m.vote_count || 0) > 15 && !seen.has(m.id) && seen.add(m.id))
    .sort((a, b) => rank(a) - rank(b) || (b.popularity || 0) - (a.popularity || 0))
    .slice(0, 10)
    .map(slim);
  return { results };
});

// Poster grid for the "tap 5 to 20 movies you love" picker, optionally narrowed to one genre.
exports.starter = onCall({ secrets: [TMDB_KEY, ANTHROPIC_API_KEY], timeoutSeconds: 120 }, async (req) => {
  const uid = requireUser(req);
  const settings = await db.doc(`users/${uid}`).get();
  const classics = settings.exists && settings.get('includeClassics');
  const floor = classics ? '0000' : String(MIN_YEAR);
  const page = Math.max(1, Math.min(20, Number(req.data && req.data.page) || 1));
  const genre = Number(req.data && req.data.genre) || 0;
  const theme = req.data && typeof req.data.theme === 'string' && Object.hasOwn(THEME_KEYWORDS, req.data.theme) ? req.data.theme : null;
  // English-language only unless the user opted into all languages; Face-off always asks for English.
  const englishOnly = (req.data && req.data.lang === 'en') || !(settings.exists && settings.get('allLanguages'));
  const en = englishOnly ? { with_original_language: 'en' } : {};
  if (genre && !Object.values(GENRE_IDS).includes(genre)) throw new HttpsError('invalid-argument', 'Unknown genre.');
  const t = tmdb();
  const since = classics ? undefined : `${MIN_YEAR}-01-01`;
  if (theme) {
    // One curated pool per story type; later pages are empty.
    if (page > 1) return { results: [] };
    let pool = [];
    try { pool = await themePool(uid, theme); } catch (err) { logger.warn('theme pool failed', theme, err.message); }
    pool = pool.filter((m) => !m.year || m.year >= Number(floor));
    if (pool.length >= 20) return { results: pool };
  }
  const kw = theme ? (await themeKeywordIds(t, theme)).join('|') : '';
  if (theme && !kw) return { results: [] };
  const [a, b] = await Promise.all(theme
    ? [
      t.get('/discover/movie', { page, with_keywords: kw, sort_by: 'vote_count.desc', 'vote_count.gte': 300, 'primary_release_date.gte': since, ...en }),
      t.get('/discover/movie', { page, with_keywords: kw, sort_by: 'vote_average.desc', 'vote_count.gte': 800, 'primary_release_date.gte': since, ...en }),
    ]
    : genre
    ? [
      t.get('/discover/movie', { page, with_genres: genre, sort_by: 'vote_count.desc', 'vote_count.gte': 1500, 'primary_release_date.gte': since, ...en }),
      t.get('/discover/movie', { page, with_genres: genre, sort_by: 'vote_average.desc', 'vote_count.gte': 2500, 'primary_release_date.gte': since, ...en }),
    ]
    : [
      t.get('/discover/movie', { page, sort_by: 'vote_count.desc', 'vote_count.gte': 3000, 'primary_release_date.gte': '1985-01-01', with_original_language: 'en' }),
      en.with_original_language ? t.get('/discover/movie', { page, sort_by: 'vote_average.desc', 'vote_count.gte': 4000, with_original_language: 'en' }) : t.get('/movie/top_rated', { page }),
    ]);
  const cutoff = new Date(Date.now() - 120 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const seen = new Set();
  const merged = [];
  const x = a.results || [], y = b.results || [];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    for (const m of [x[i], y[i]]) {
      // Only established movies people have actually seen: released a while ago, plenty of votes.
      if (m && m.poster_path && !seen.has(m.id) && m.release_date && m.release_date <= cutoff && m.release_date.slice(0, 4) >= floor && (m.vote_count || 0) >= (theme ? 300 : 1500)) { seen.add(m.id); merged.push(slim(m)); }
    }
  }
  return { results: merged };
});

// Cast with headshots for one movie (older saved picks predate castPeople in the detail cache).
exports.credits = onCall({ secrets: [TMDB_KEY] }, async (req) => {
  requireUser(req);
  const id = Number(req.data && req.data.id);
  if (!Number.isInteger(id) || id <= 0) throw new HttpsError('invalid-argument', 'Bad id.');
  const m = await tmdb().get(`/movie/${id}`, { append_to_response: 'credits' });
  const res = m.credits || {};
  const extra = { backdrop: m.backdrop_path ? `https://image.tmdb.org/t/p/w1280${m.backdrop_path}` : null, overview: m.overview || '', genres: (m.genres || []).map((g) => g.name), runtime: m.runtime || null };
  const cast = (res.cast || []).slice(0, 8).map((c) => ({ name: c.name, role: c.character || '', photo: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : null }));
  return { cast, ...extra };
});

// Actor search for the "Starring" picker.
exports.actors = onCall({ secrets: [TMDB_KEY] }, async (req) => {
  requireUser(req);
  const q = String((req.data && req.data.q) || '').trim().slice(0, 60);
  if (q.length < 2) return { results: [] };
  const res = await tmdb().get('/search/person', { query: q, include_adult: false });
  const results = (res.results || [])
    .filter((p) => p.known_for_department === 'Acting')
    .slice(0, 8)
    .map((p) => ({ id: p.id, name: p.name, photo: p.profile_path ? `https://image.tmdb.org/t/p/w185${p.profile_path}` : null, known: (p.known_for || []).map((m) => m.title || m.name).filter(Boolean).slice(0, 2).join(', ') }));
  return { results };
});

exports.providers = onCall({ secrets: [TMDB_KEY] }, async (req) => {
  requireUser(req);
  const region = String((req.data && req.data.region) || 'US').slice(0, 2).toUpperCase();
  const res = await tmdb().get('/watch/providers/movie', { watch_region: region });
  const list = (res.results || [])
    .sort((x, y) => ((x.display_priorities || {})[region] ?? x.display_priority) - ((y.display_priorities || {})[region] ?? y.display_priority))
    // Keep subscription services; drop rental stores, add-on channels and aggregator listings.
    .filter((p) => !/store|channel|justwatch|amazon video|with ads|roku premium|google play|youtube$|fandango|vudu|microsoft/i.test(p.provider_name))
    .slice(0, 60)
    .map((p) => ({ id: p.provider_id, name: p.provider_name, logo: p.logo_path ? `https://image.tmdb.org/t/p/w92${p.logo_path}` : null }));
  return { providers: list };
});

exports.analyze = onCall(withSecrets(), async (req) => {
  const uid = requireUser(req);
  const id = Number(req.data && req.data.id);
  if (!Number.isInteger(id) || id <= 0) throw new HttpsError('invalid-argument', 'Bad movie id.');
  return getAnalysis(uid, id);
});

exports.fingerprint = onCall(withSecrets(), async (req) => {
  const uid = requireUser(req);
  const person = await loadPerson(uid, req.data && req.data.personId);
  return { fingerprint: await buildFingerprint(uid, person) };
});

/** Reference movies for a search: title plus the shared, cached craft analysis. */
async function loadRefs(uid, refs) {
  const list = (Array.isArray(refs) ? refs : []).filter((r) => r && Number.isInteger(Number(r.id))).slice(0, 4);
  return mapLimit(list, 4, async (r) => {
    try {
      const { detail: d, analysis: a } = await getAnalysis(uid, Number(r.id));
      return { id: d.id, title: d.title, year: d.year, appeal: a.appeal, traits: a.traits };
    } catch (err) {
      logger.warn('ref analysis failed', r.id, err.message);
      return { id: Number(r.id), title: String(r.title || '').slice(0, 80), year: Number(r.year) || null };
    }
  });
}

const cleanMoods = (v) => (Array.isArray(v) ? v : []).filter((m) => P.MOODS[m]).slice(0, 4);
const duelMovie = (m) => ({ id: Number(m && m.id) || 0, title: String((m && m.title) || '').slice(0, 80), year: Number(m && m.year) || null });
const cleanDuel = (v) => (Array.isArray(v) ? v : []).filter((d) => d && d.win && d.lose && d.win.title && d.lose.title).slice(0, 12).map((d) => ({ win: duelMovie(d.win), lose: duelMovie(d.lose) }));
const cleanThemes = (v) => (Array.isArray(v) ? v : []).filter((k) => typeof k === 'string' && Object.hasOwn(P.THEMES, k)).slice(0, 3);
const cleanGenres = (v) => (Array.isArray(v) ? v : []).filter((g) => P.GENRES.includes(g)).slice(0, 4);

/**
 * Shared recommender for Discover, Tonight and live Together sessions.
 * people: loaded person records (with fingerprints, optionally `wants`).
 */
/** Chosen actors from the client: up to 10 {id, name}. */
function cleanActors(list) {
  return (Array.isArray(list) ? list : []).slice(0, 10)
    .map((a) => ({ id: Number(a && a.id), name: String((a && a.name) || '').slice(0, 60) }))
    .filter((a) => Number.isInteger(a.id) && a.id > 0 && a.name);
}

/** Every feature film the chosen actors acted in, most shared and best known first. TMDB only, no AI. */
async function actorCandidates(actors, { englishOnly, minYear, excludeIds }) {
  const t = tmdb();
  const byId = new Map();
  await Promise.all(actors.map(async (a) => {
    const res = await t.get(`/person/${a.id}/movie_credits`).catch(() => ({ cast: [] }));
    for (const m of res.cast || []) {
      const year = Number(String(m.release_date || '').slice(0, 4)) || null;
      if (!year || (m.vote_count || 0) < 150 || excludeIds.has(m.id)) continue;
      if ((m.genre_ids || []).includes(99) || /^(himself|herself|self)\b/i.test(m.character || '')) continue;
      if (englishOnly && m.original_language !== 'en') continue;
      if (minYear && year < minYear) continue;
      const c = byId.get(m.id) || { id: m.id, title: m.title, year, votes: m.vote_count || 0, actors: [] };
      if (!c.actors.includes(a.name)) c.actors.push(a.name);
      byId.set(m.id, c);
    }
  }));
  return [...byId.values()].sort((x, y) => y.actors.length - x.actors.length || y.votes - x.votes).slice(0, 80);
}

async function runRecommend(uid, { people, data, region, myServices, serviceNames, includeClassics, englishOnly = true, keepAll = false }) {
  const actors = cleanActors(data.actors);
  const moods = cleanMoods(data.moods || (data.mood ? [data.mood] : []));
  const genres = cleanGenres(data.genres);
  const themes = cleanThemes(data.themes);
  const eras = (Array.isArray(data.eras) ? data.eras : []).filter((e) => P.ERAS[e]);
  const discovery = P.DISCOVERY[data.discovery] ? data.discovery : null;
  const nudity = data.nudity === 'yes' || data.nudity === 'no' ? data.nudity : null;
  const maxRuntime = Number(data.maxRuntime) > 0 ? Number(data.maxRuntime) : null;
  const useServices = false; // streaming-service filtering was removed from the app (Ethan, 2026-12-19)
  const refs = await loadRefs(uid, data.refs);
  const duel = cleanDuel(data.duel);
  const wantGenres = new Set([...genres, ...people.flatMap((p) => (p.wants && p.wants.genres) || [])]);
  const tonight = !!(actors.length || duel.length || themes.length || moods.length || genres.length || refs.length || eras.length || discovery || maxRuntime || useServices || people.some((p) => p.wants));

  const excludeIds = new Set((Array.isArray(data.exclude) ? data.exclude : []).map(Number));
  const excludeTitles = [];
  for (const d of duel) for (const m of [d.win, d.lose]) { if (m.id) excludeIds.add(m.id); excludeTitles.push(`${m.title} (${m.year})`); }
  for (const r of [...refs, ...people.flatMap((p) => (p.wants && p.wants.refs) || [])]) { excludeIds.add(r.id); excludeTitles.push(`${r.title} (${r.year})`); }
  for (const p of people) {
    for (const f of p.favorites) { excludeIds.add(f.id); excludeTitles.push(`${f.title} (${f.year})`); }
    for (const [fid, f] of Object.entries(p.feedback || {})) { excludeIds.add(Number(fid)); excludeTitles.push(`${f.title} (${f.year})`); }
  }
  // Saved for later counts as already found.
  for (const p of people) for (const [fid, w] of Object.entries(p.watchlist || {})) { excludeIds.add(Number(fid)); if (w && w.title) excludeTitles.push(`${w.title} (${w.year})`); }
  // Recently shown: steer the model away, then filter, so each search brings new movies.
  const recentCut = Date.now() - SHOWN_DAYS * 24 * 3600 * 1000;
  const recent = new Map();
  for (const p of people) for (const [sid, sh] of Object.entries(p.shown || {})) if (sh && sh.at > recentCut) recent.set(Number(sid), sh);
  const recentTitles = [...recent.values()].sort((a, b) => b.at - a.at).slice(0, 90).map((sh) => `${sh.t} (${sh.y})`);
  for (const t of (Array.isArray(data.excludeTitles) ? data.excludeTitles : []).slice(0, 60)) excludeTitles.push(String(t).slice(0, 80));

  const minYear = includeClassics ? null : MIN_YEAR;
  const actorVibe = actors.length > 0 && data.actorMode === 'vibe';
  const cast = actors.length && !actorVibe ? await actorCandidates(actors, { englishOnly, minYear: eras.includes('classic') ? null : minYear, excludeIds }) : null;
  if (cast && !cast.length) throw new HttpsError('not-found', 'No matching movies with those actors. Try other actors or fewer filters.');
  const castByTitle = cast && new Map(cast.map((c) => [normTitle(c.title), c]));
  let count = tonight ? 16 : 15;
  if (cast) count = Math.min(count, cast.length); // 10 are shown; the rest cover picks that fail verification or were shown recently
  const { system, user } = P.recommendPrompt({
    nudity, englishOnly, people, count, actors, cast, actorVibe, moods, genres, themes, refs, duel, eras, discovery, maxRuntime,
    minYear: eras.includes('classic') ? null : minYear,
    services: useServices ? serviceNames : [],
    exclude: [...new Set(excludeTitles)],
    // Without taste, past picks would prime the model toward the old taste, so they are only filtered after.
    recentlyShown: data.useTaste === false ? [] : recentTitles,
  });
  const { picks } = await claude(uid, { system, user, schema: P.RECS_SCHEMA, effort: 'low', kind: 'recommend' });

  const verified = await mapLimit(picks, 6, async (pick) => {
    try {
      if (cast) {
        const c = castByTitle.get(normTitle(pick.title));
        return c ? { ...pick, movie: await getDetail(c.id, region) } : null;
      }
      const d = await verifyPick(pick, region, englishOnly);
      return d ? { ...pick, movie: d } : null;
    } catch (err) {
      logger.warn('verify failed', pick.title, err.message);
      return null;
    }
  });

  const seen = new Set();
  let results = verified.filter((r) => {
    if (!r || excludeIds.has(r.movie.id) || seen.has(r.movie.id)) return false;
    seen.add(r.movie.id);
    if (maxRuntime && r.movie.runtime && r.movie.runtime > maxRuntime + 5) return false;
    if (minYear && !eras.includes('classic') && r.movie.year && r.movie.year < minYear) return false;
    if (eras.length && r.movie.year && !eras.some((e) => r.movie.year >= P.ERAS[e][0] - 1 && r.movie.year <= P.ERAS[e][1] + 1)) return false;
    return true;
  });
  // Genre is a soft filter: in-genre picks first, others only to fill a thin list.
  if (wantGenres.size) {
    const inGenre = results.filter((r) => r.movie.genres.some((g) => wantGenres.has(g)));
    results = inGenre.length >= 5 ? inGenre : [...inGenre, ...results.filter((r) => !inGenre.includes(r))];
  }

  const svc = new Set(myServices.map(Number));
  // A movie on "HBO Max Amazon Channel" still counts for someone who has HBO Max.
  const svcNames = serviceNames.map((n) => n.toLowerCase());
  const mine = (p) => svc.has(p.id) || svcNames.some((n) => p.name.toLowerCase().startsWith(n));
  results = results.map((r) => ({ ...r, onYourServices: [...r.movie.providers.stream, ...r.movie.providers.free].filter(mine) }));
  if (useServices) {
    const avail = results.filter((r) => r.onYourServices.length);
    const rest = results.filter((r) => !r.onYourServices.length).map((r) => ({ ...r, unavailable: true }));
    // Live sessions keep everything (playable first); solo searches stay strict.
    results = [...avail, ...(keepAll ? rest : rest.slice(0, Math.max(0, 4 - avail.length)))];
  }
  // Fresh movies first; recently shown ones only fill in when the list would be thin.
  const fresh = results.filter((r) => !recent.has(r.movie.id));
  results = fresh.length >= 6 ? fresh : [...fresh, ...results.filter((r) => recent.has(r.movie.id))];
  results = results.slice(0, 10);
  await rememberShown(uid, people, results);
  return results;
}

const SHOWN_DAYS = 21;
const SHOWN_KEEP = 250;
/** Keeps a per-person log of recommended movies so later searches don't repeat them. */
async function rememberShown(uid, people, results) {
  const now = Date.now();
  await Promise.all(people.map(async (p) => {
    try {
      const shown = { ...(p.shown || {}) };
      for (const r of results) shown[r.movie.id] = { t: r.movie.title, y: r.movie.year || null, at: now };
      const keep = Object.entries(shown).sort((a, b) => b[1].at - a[1].at).slice(0, SHOWN_KEEP);
      await db.doc(`users/${uid}/people/${p.id}`).update({ shown: Object.fromEntries(keep) });
    } catch (err) { logger.warn('remember shown failed', p.id, err.message); }
  }));
}

exports.recommend = onCall(withSecrets(), async (req) => {
  const uid = requireUser(req);
  const data = req.data || {};
  const ids = Array.isArray(data.personIds) ? [...new Set(data.personIds)].slice(0, 4) : [];
  if (!ids.length) throw new HttpsError('invalid-argument', 'Pick who is watching.');
  const userSnap = await db.doc(`users/${uid}`).get();
  const people = [];
  // useTaste:false leaves the taste fingerprint and favorites out, so only this search's choices count.
  const useTaste = data.useTaste !== false;
  for (const pid of ids) {
    const person = await loadPerson(uid, pid);
    people.push(useTaste ? await maybeFingerprint(uid, person) : { ...person.data, fingerprint: null, favorites: [] });
  }
  const d = req.data || {};
  const hasInput = ['actors', 'moods', 'genres', 'themes', 'refs', 'duel'].some((k) => Array.isArray(d[k]) && d[k].length);
  if (!hasInput && people.every((p) => !p.fingerprint)) throw new HttpsError('failed-precondition', 'Pick a mood, genre or movie first.');
  const picks = await runRecommend(uid, {
    people, data,
    region: (userSnap.exists && userSnap.get('region')) || 'US',
    myServices: (userSnap.exists && userSnap.get('services')) || [],
    serviceNames: (userSnap.exists && userSnap.get('serviceNames')) || [],
    includeClassics: userSnap.exists && !!userSnap.get('includeClassics'),
    englishOnly: !(userSnap.exists && userSnap.get('allLanguages')),
  });
  return { picks, people: people.map((p) => ({ id: p.id, name: p.name })) };
});

// ---------- live Together sessions ----------
// sessions/{code}: each person joins from their own phone, fills in their own choices
// (written straight to Firestore), taps ready, and the last one in triggers `go`.

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const SESSION_TTL_MS = 24 * 3600 * 1000;
const MAX_MEMBERS = 2;

function memberEntry(person, extra = {}) {
  return { name: person.data.name || 'Guest', color: person.data.color || '#22d3ee', personId: person.data.id, ready: false, moods: [], genres: [], refs: [], maxRuntime: 0, useServices: true, joinedAt: Date.now(), ...extra };
}

async function openSession(code) {
  const ref = db.doc(`sessions/${String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8)}`);
  const snap = await ref.get();
  if (!snap.exists || Date.now() - (snap.get('createdAt') || 0) > SESSION_TTL_MS) throw new HttpsError('not-found', 'That session code has expired or does not exist.');
  return { ref, snap };
}

exports.session = onCall(withSecrets(), async (req) => {
  const uid = requireUser(req);
  const data = req.data || {};
  const action = data.action;

  if (action === 'create') {
    const person = await loadPerson(uid, data.personId);
    for (let i = 0; i < 8; i++) {
      const code = Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
      const ref = db.doc(`sessions/${code}`);
      const ok = await db.runTransaction(async (tx) => {
        if ((await tx.get(ref)).exists) return false;
        tx.set(ref, { host: uid, createdAt: Date.now(), status: 'open', round: 1, picks: [], error: null, members: { [uid]: memberEntry(person) } });
        return true;
      });
      if (ok) return { code };
    }
    throw new HttpsError('unavailable', 'Could not make a code. Try again.');
  }

  const { ref } = await openSession(data.code);

  if (action === 'join') {
    const person = await loadPerson(uid, data.personId);
    await db.runTransaction(async (tx) => {
      const s = (await tx.get(ref)).data();
      const members = s.members || {};
      if (members[uid]) { tx.update(ref, { [`members.${uid}.personId`]: person.data.id, [`members.${uid}.name`]: person.data.name, [`members.${uid}.color`]: person.data.color }); return; }
      if (Object.keys(members).length >= MAX_MEMBERS) throw new HttpsError('failed-precondition', 'This session is full.');
      // The second person gets a color that differs from the host's.
      const used = Object.values(members).map((m) => m.color);
      const color = used.includes(person.data.color) ? ['#22d3ee', '#ff3d81', '#b6ff5c', '#ffb547'].find((c) => !used.includes(c)) : person.data.color;
      tx.update(ref, { [`members.${uid}`]: memberEntry(person, { color }) });
    });
    return { code: ref.id };
  }

  const snap = await ref.get();
  const s = snap.data();
  if (!s.members || !s.members[uid]) throw new HttpsError('permission-denied', 'Join the session first.');

  if (action === 'leave') {
    await db.runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data();
      const left = Object.keys(cur.members || {}).filter((k) => k !== uid);
      if (!left.length) tx.delete(ref);
      else tx.update(ref, { [`members.${uid}`]: FieldValue.delete(), status: 'open', picks: [] });
    });
    return { ok: true };
  }

  if (action === 'reset') {
    const upd = { status: 'open', picks: [], error: null, round: (s.round || 1) + 1 };
    for (const k of Object.keys(s.members)) upd[`members.${k}.ready`] = false;
    await ref.update(upd);
    return { ok: true };
  }

  if (action === 'go') {
    const claimed = await db.runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data();
      const ms = Object.values(cur.members || {});
      if (cur.status !== 'open' || ms.length < 2 || !ms.every((m) => m.ready)) return false;
      tx.update(ref, { status: 'cooking', cookingAt: Date.now(), error: null });
      return true;
    });
    if (!claimed) return { started: false };
    try {
      const people = [];
      let myServices = [], serviceNames = [], region = 'US', includeClassics = false, englishOnly = true;
      const runtimes = [];
      for (const [mUid, m] of Object.entries(s.members)) {
        const person = await maybeFingerprint(mUid, await loadPerson(mUid, m.personId));
        const refs = await loadRefs(mUid, m.refs);
        person.name = m.name || person.name;
        person.wants = { moods: cleanMoods(m.moods), genres: cleanGenres(m.genres), refs };
        people.push(person);
        if (Number(m.maxRuntime) > 0) runtimes.push(Number(m.maxRuntime));
        const us = await db.doc(`users/${mUid}`).get();
        if (us.exists) {
          if (m.useServices) { myServices = myServices.concat(us.get('services') || []); serviceNames = serviceNames.concat(us.get('serviceNames') || []); }
          if (mUid === s.host) { region = us.get('region') || 'US'; includeClassics = !!us.get('includeClassics'); englishOnly = !us.get('allLanguages'); }
        }
      }
      const picks = await runRecommend(uid, {
        people,
        data: { maxRuntime: runtimes.length ? Math.min(...runtimes) : null, useServices: myServices.length > 0 },
        region, myServices: [...new Set(myServices)], serviceNames: [...new Set(serviceNames)], includeClassics, englishOnly, keepAll: true,
      });
      await ref.update({ status: 'done', picks, doneAt: Date.now() });
      return { started: true };
    } catch (err) {
      logger.error('session go failed', err);
      await ref.update({ status: 'error', error: err.message || 'Something went wrong.' });
      throw err instanceof HttpsError ? err : new HttpsError('internal', err.message);
    }
  }

  throw new HttpsError('invalid-argument', 'Unknown action.');
});

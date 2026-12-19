'use strict';
// Kindred back end: callable Cloud Functions. API keys live in Secret Manager.

const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { setGlobalOptions } = require('firebase-functions/v2');
const { defineSecret } = require('firebase-functions/params');
const logger = require('firebase-functions/logger');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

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
const DETAIL_VERSION = 2; // bump when the cached detail shape changes
const MIN_YEAR = 1980; // default floor for recommendations
const DETAIL_TTL_MS = 3 * 24 * 3600 * 1000; // streaming availability changes, so refresh every few days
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
    return await askJSON(ANTHROPIC_API_KEY.value(), args);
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
    const analysis = await claude(uid, { system, user, schema: P.ANALYSIS_SCHEMA, effort: 'medium' });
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
  const fp = await claude(uid, { system, user, schema: P.FINGERPRINT_SCHEMA, effort: 'high' });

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

async function ensureFingerprint(uid, person) {
  const d = person.data;
  const stale = !d.fingerprint || d.fingerprintHash !== favoritesHash(d.favorites || []);
  if (stale) d.fingerprint = await buildFingerprint(uid, person);
  return d;
}

const normTitle = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/^the\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Find the TMDB movie Claude meant. Titles must match; the year may be off by one. */
async function verifyPick(pick, region) {
  const t = tmdb();
  const want = normTitle(pick.title);
  const yearOk = (m) => Math.abs(Number(String(m.release_date || '').slice(0, 4)) - pick.year) <= 1;
  const titleOk = (m) => normTitle(m.title) === want || normTitle(m.original_title) === want;
  const res = await t.get('/search/movie', { query: pick.title, include_adult: false });
  const results = res.results || [];
  const hit = results.find((m) => titleOk(m) && yearOk(m))
    || results.find((m) => yearOk(m) && (normTitle(m.title).startsWith(want) || want.startsWith(normTitle(m.title))) && (m.vote_count || 0) > 50);
  if (!hit) return null;
  return getDetail(hit.id, region);
}

// ---------- callable endpoints ----------

exports.search = onCall({ secrets: [TMDB_KEY] }, async (req) => {
  requireUser(req);
  const q = String((req.data && req.data.q) || '').trim().slice(0, 80);
  if (q.length < 2) return { results: [] };
  const res = await tmdb().get('/search/movie', { query: q, include_adult: false });
  const results = (res.results || [])
    .filter((m) => m.release_date && (m.vote_count || 0) > 15)
    .sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
    .slice(0, 8)
    .map(slim);
  return { results };
});

// Poster grid for the "tap 5 to 20 movies you love" picker.
exports.starter = onCall({ secrets: [TMDB_KEY] }, async (req) => {
  const uid = requireUser(req);
  const settings = await db.doc(`users/${uid}`).get();
  const floor = settings.exists && settings.get('includeClassics') ? '0000' : String(MIN_YEAR);
  const page = Math.max(1, Math.min(20, Number(req.data && req.data.page) || 1));
  const t = tmdb();
  const [top, pop] = await Promise.all([
    t.get('/movie/top_rated', { page }),
    t.get('/discover/movie', { page, sort_by: 'vote_count.desc', 'vote_count.gte': 3000, 'primary_release_date.gte': '1985-01-01', with_original_language: 'en' }),
  ]);
  const cutoff = new Date(Date.now() - 120 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  const seen = new Set();
  const merged = [];
  const a = pop.results || [], b = top.results || [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    for (const m of [a[i], b[i]]) {
      // Only established movies people have actually seen: released a while ago, plenty of votes.
      if (m && m.poster_path && !seen.has(m.id) && m.release_date && m.release_date <= cutoff && m.release_date.slice(0, 4) >= floor && (m.vote_count || 0) >= 1500) { seen.add(m.id); merged.push(slim(m)); }
    }
  }
  return { results: merged };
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

exports.recommend = onCall(withSecrets(), async (req) => {
  const uid = requireUser(req);
  const data = req.data || {};
  const ids = Array.isArray(data.personIds) ? [...new Set(data.personIds)].slice(0, 4) : [];
  if (!ids.length) throw new HttpsError('invalid-argument', 'Pick who is watching.');

  const userSnap = await db.doc(`users/${uid}`).get();
  const region = (userSnap.exists && userSnap.get('region')) || 'US';
  const myServices = (userSnap.exists && userSnap.get('services')) || [];

  const people = [];
  for (const pid of ids) people.push(await ensureFingerprint(uid, await loadPerson(uid, pid)));

  const moods = (Array.isArray(data.moods) ? data.moods : data.mood ? [data.mood] : []).filter((m) => P.MOODS[m]).slice(0, 4);
  const eras = (Array.isArray(data.eras) ? data.eras : []).filter((e) => P.ERAS[e]);
  const discovery = P.DISCOVERY[data.discovery] ? data.discovery : null;
  const maxRuntime = Number(data.maxRuntime) > 0 ? Number(data.maxRuntime) : null;
  const useServices = !!data.useServices && myServices.length > 0;
  const tonight = !!(moods.length || eras.length || discovery || maxRuntime || useServices);

  const excludeIds = new Set((Array.isArray(data.exclude) ? data.exclude : []).map(Number));
  const excludeTitles = [];
  for (const p of people) {
    for (const f of p.favorites) { excludeIds.add(f.id); excludeTitles.push(`${f.title} (${f.year})`); }
    for (const [fid, f] of Object.entries(p.feedback || {})) { excludeIds.add(Number(fid)); excludeTitles.push(`${f.title} (${f.year})`); }
  }
  for (const t of (Array.isArray(data.excludeTitles) ? data.excludeTitles : []).slice(0, 60)) excludeTitles.push(String(t).slice(0, 80));

  const serviceNames = useServices ? (userSnap.get('serviceNames') || []) : [];
  const minYear = userSnap.exists && userSnap.get('includeClassics') ? null : MIN_YEAR;
  const count = tonight ? 18 : 14;
  const { system, user } = P.recommendPrompt({ people, count, moods, eras, discovery, maxRuntime, minYear: eras.includes('classic') ? null : minYear, services: serviceNames, exclude: [...new Set(excludeTitles)] });
  const { picks } = await claude(uid, { system, user, schema: P.RECS_SCHEMA, effort: 'medium' });

  const verified = await mapLimit(picks, 6, async (pick) => {
    try {
      const d = await verifyPick(pick, region);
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

  const svc = new Set(myServices.map(Number));
  // A movie on "HBO Max Amazon Channel" still counts for someone who has HBO Max.
  const svcNames = ((userSnap.exists && userSnap.get('serviceNames')) || []).map((n) => n.toLowerCase());
  const mine = (p) => svc.has(p.id) || svcNames.some((n) => p.name.toLowerCase().startsWith(n));
  results = results.map((r) => {
    const onMine = [...r.movie.providers.stream, ...r.movie.providers.free].filter(mine);
    return { ...r, onYourServices: onMine };
  });
  if (useServices) {
    const avail = results.filter((r) => r.onYourServices.length);
    const rest = results.filter((r) => !r.onYourServices.length).map((r) => ({ ...r, unavailable: true }));
    results = [...avail, ...rest.slice(0, Math.max(0, 4 - avail.length))];
  }

  return { picks: results.slice(0, 10), people: people.map((p) => ({ id: p.id, name: p.name })) };
});

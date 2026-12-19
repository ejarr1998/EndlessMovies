'use strict';
// Thin TMDB client. Accepts either a v4 read-access token (JWT, sent as Bearer)
// or a v3 API key (sent as ?api_key=).

const BASE = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';

function makeTmdb(key) {
  const isBearer = key.startsWith('eyJ');

  async function get(path, params = {}) {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
    if (!isBearer) url.searchParams.set('api_key', key);
    const headers = { accept: 'application/json' };
    if (isBearer) headers.authorization = `Bearer ${key}`;
    const res = await fetch(url, { headers });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`TMDB ${res.status} on ${path}: ${body.slice(0, 200)}`);
    }
    return res.json();
  }

  return { get };
}

const yearOf = (d) => (d ? Number(String(d).slice(0, 4)) || null : null);
const poster = (p, size = 'w342') => (p ? `${IMG}${size}${p}` : null);

/** Compact search/list result used by the client. */
function slim(m) {
  return {
    id: m.id,
    title: m.title,
    year: yearOf(m.release_date),
    poster: poster(m.poster_path),
    backdrop: poster(m.backdrop_path, 'w780'),
    rating: m.vote_average ? Math.round(m.vote_average * 10) / 10 : null,
    votes: m.vote_count || 0,
  };
}

/** Full detail record (credits + providers) used for analysis and rec cards. */
function detail(m, region = 'US') {
  const crew = (m.credits && m.credits.crew) || [];
  const cast = (m.credits && m.credits.cast) || [];
  const prov = (m['watch/providers'] && m['watch/providers'].results && m['watch/providers'].results[region]) || {};
  const mapP = (arr) => (arr || []).map((p) => ({ id: p.provider_id, name: p.provider_name, logo: poster(p.logo_path, 'w92') }));
  return {
    ...slim(m),
    runtime: m.runtime || null,
    genres: (m.genres || []).map((g) => g.name),
    overview: m.overview || '',
    tagline: m.tagline || '',
    imdbId: m.imdb_id || null,
    directors: crew.filter((c) => c.job === 'Director').map((c) => c.name),
    writers: crew.filter((c) => ['Screenplay', 'Writer'].includes(c.job)).map((c) => c.name).slice(0, 3),
    cast: cast.slice(0, 5).map((c) => c.name),
    castPeople: cast.slice(0, 8).map((c) => ({ name: c.name, role: c.character || '', photo: poster(c.profile_path, 'w185') })),
    providers: {
      link: prov.link || null,
      stream: mapP(prov.flatrate),
      free: mapP([...(prov.free || []), ...(prov.ads || [])]),
      rent: mapP(prov.rent),
    },
  };
}

module.exports = { makeTmdb, slim, detail, yearOf, poster };

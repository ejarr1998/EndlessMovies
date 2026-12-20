// Waiting states: each one shows what Kindred is actually doing, and most react to touch.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const T0 = Date.now();

/**
 * Text that steps through phrases. With once, it stops on the last phrase; t0 keeps the
 * position steady across re-renders.
 */
export function cycle(words, { ms = 2000, t0 = T0, once = false } = {}) {
  const i = idx(words.length, ms, t0, once);
  return `<span class="cycle" data-cycle="${esc(words.join('|'))}" data-ms="${ms}" data-t0="${t0}" ${once ? 'data-once' : ''}>${esc(words[i])}</span>`;
}
function idx(n, ms, t0, once) {
  const k = Math.floor((Date.now() - t0) / ms);
  return once ? Math.min(k, n - 1) : k % n;
}
setInterval(() => {
  document.querySelectorAll('[data-cycle]').forEach((el) => {
    const w = el.dataset.cycle.split('|');
    const next = w[idx(w.length, Number(el.dataset.ms), Number(el.dataset.t0), el.hasAttribute('data-once'))];
    if (el.textContent !== next) {
      el.classList.remove('tick');
      void el.offsetWidth; // restart the swap animation
      el.textContent = next;
      el.classList.add('tick');
    }
  });
}, 350);

// A radar shape that keeps morphing, like a taste being worked out.
function morphRadar(color = 'var(--violet)') {
  const n = 9, cx = 60, cy = 60, R = 48;
  const shape = (seed) => Array.from({ length: n }, (_, i) => {
    const f = 0.3 + 0.7 * Math.abs(Math.sin(seed * 7.3 + i * 2.1));
    const a = (Math.PI * 2 * i) / n - Math.PI / 2;
    return `${(cx + Math.cos(a) * R * f).toFixed(1)},${(cy + Math.sin(a) * R * f).toFixed(1)}`;
  }).join(' ');
  const web = (f) => Array.from({ length: n }, (_, i) => { const a = (Math.PI * 2 * i) / n - Math.PI / 2; return `${cx + Math.cos(a) * R * f},${cy + Math.sin(a) * R * f}`; }).join(' ');
  const vals = [1, 2, 3, 4, 1].map(shape).join(';');
  return `<svg class="morph" viewBox="0 0 120 120" aria-hidden="true">
    ${[0.4, 0.7, 1].map((f) => `<polygon class="web" points="${web(f)}"/>`).join('')}
    <polygon class="blob" points="${shape(1)}" style="color:${color}"><animate attributeName="points" dur="6s" repeatCount="indefinite" values="${vals}" calcMode="spline" keySplines=".4 0 .2 1;.4 0 .2 1;.4 0 .2 1;.4 0 .2 1"/></polygon>
  </svg>`;
}

/** Fingerprint build: favorites orbit a morphing radar and light up as each one is decoded. */
export function decoder(person, decoded, t0) {
  const favs = person.favorites.slice(0, 12);
  const done = person.favorites.filter((f) => decoded.has(f.id)).length;
  const total = person.favorites.length;
  return `
  <div class="decoder" data-decoder="${person.id}" style="--n:${favs.length};--pc:${person.color}">
    <div class="dec-orbit">${favs.map((f, i) => `
      <div class="dec-item ${decoded.has(f.id) ? 'done' : ''}" data-dec="${f.id}" style="--i:${i}">
        <div class="dec-tile">${f.poster ? `<img src="${f.poster}" alt="">` : ''}<i></i></div>
      </div>`).join('')}
    </div>
    <div class="dec-core">${morphRadar(person.color)}<b><span class="dec-n">${done}</span><small>/${total}</small></b></div>
  </div>
  <p class="dec-status">${cycle(done < total
    ? ['Reading pacing', 'Mapping structure', 'Listening to dialogue', 'Feeling the tone', 'Studying the directing']
    : ['Finding the through-line', 'Naming your style'], { ms: 2200 })}</p>
  <p class="dec-sub muted small">${done < total ? 'Each movie is decoded once and cached for good.' : 'Almost there.'}</p>`;
}

/**
 * Recommendation search, full screen: candidate posters fly in one at a time, get scanned,
 * and either fall away or lock into the tray of keepers. Your traits flash one at a time.
 * posters: image URLs already on the device (favorites, starters, earlier picks).
 */
const SCAN_N = 20, SCAN_STEP = 1.4; // seconds per candidate
const KEEP = new Set([2, 5, 9, 12, 16, 19]);
export function matcher(people, t0, posters = []) {
  // Honest by design: the posters are the movies the search is built from (your favorites and
  // reference picks), read one at a time; what they yield is traits, not picks.
  const traits = people.flatMap((p) => (p.fingerprint?.traits || []).slice(0, people.length > 1 ? 3 : 6).map((t) => t.label)).filter(Boolean);
  const words = traits.length ? traits : ['Pacing', 'Tone', 'Dialogue', 'Structure', 'Directing', 'Stakes'];
  const pool = posters.filter(Boolean);
  const elapsed = (Date.now() - (t0 || Date.now())) / 1000;
  const cards = pool.length ? Array.from({ length: SCAN_N }, (_, i) => {
    const delay = (i * SCAN_STEP - elapsed) % (SCAN_N * SCAN_STEP);
    return `<span class="sc-card" style="--d:${delay.toFixed(2)}s"><img src="${esc(pool[i % pool.length])}" alt=""></span>`;
  }).join('') : '';
  const chips = [...KEEP].map((at, j) => {
    const delay = (at * SCAN_STEP + 3.6 * SCAN_STEP / 5 - elapsed) % (SCAN_N * SCAN_STEP);
    return `<span class="sc-chip" style="--d:${delay.toFixed(2)}s">${esc(words[j % words.length])}</span>`;
  }).join('');
  return `
  <div class="scan" role="status" aria-label="Finding your picks" style="--dur:${SCAN_N * SCAN_STEP}s">
    <div class="sc-glow" aria-hidden="true"></div>
    <div class="sc-head">
      <small>${pool.length ? 'Reading what you love' : 'Matching on'}</small>
      <b class="sc-trait">${cycle(words, { ms: 2600, t0 })}</b>
    </div>
    <div class="sc-stage" aria-hidden="true" style="--dur:${SCAN_N * SCAN_STEP}s">
      <span class="sc-frame"><i></i><i></i><i></i><i></i><em></em></span>
      ${cards}
    </div>
    <div class="sc-foot">
      <span class="sc-tray" aria-hidden="true">${chips}</span>
      <p class="dec-status">${cycle([pool.length ? 'Reading your favorites' : 'Reading your mood', 'Looking past genre', 'Searching every decade', 'Checking each pick is real', 'Almost there'], { ms: 7000, t0, once: true })}</p>
      <div class="sc-btns"><button class="btn ghost" data-cancelrecs>Cancel</button><button class="link" data-scanhide>Keep browsing</button></div>
    </div>
  </div>
  <div class="scan-inline"><span class="dots"><i></i><i></i><i></i></span>Finding your picks<button class="link" data-cancelrecs>Cancel</button></div>`;
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-scanhide]')) document.body.classList.add('scan-min'); });

/** Live Together: two orbs spiral into one while the picks are made. */
export function fusion(members, t0) {
  const [a, b] = members;
  const words = members.flatMap((m) => [...(m.genres || []), ...(m.refs || []).map((r) => r.title)]).slice(0, 6);
  return `
  <div class="fusion" style="--a:${a?.color || 'var(--pink)'};--b:${b?.color || 'var(--cyan)'}">
    <div class="fz-stage" aria-hidden="true">
      <span class="fz-orb a"></span><span class="fz-orb b"></span><span class="fz-core"></span>
      ${words.map((w, i) => `<span class="fz-word" style="--i:${i};--k:${words.length}">${esc(w)}</span>`).join('')}
    </div>
    <p class="dec-status">${cycle([`Blending ${a?.name || ''} + ${b?.name || ''}`, 'Finding the overlap', 'Honoring both moods', 'Checking each pick is real', 'Locking in your picks'], { ms: 7000, t0, once: true })}</p>
  </div>`;
}

export const posterSkeletons = (n = 12) => Array.from({ length: n }, (_, i) => `<div class="poster ghost-tile" style="animation-delay:${i * 40}ms"></div>`).join('');

export const lineSkeletons = (n = 4) => `<div class="lines">${Array.from({ length: n }, (_, i) => `<i style="width:${92 - ((i * 23) % 40)}%;animation-delay:${i * 90}ms"></i>`).join('')}</div>`;

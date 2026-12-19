'use strict';
// Prompts and JSON schemas for Kindred's three Claude jobs:
//   1. analyzeMovie   -> why a movie works (craft traits, not plot or genre)
//   2. fingerprint    -> what a person's favorites share
//   3. recommend      -> cross-genre picks that match the fingerprint(s)

const CATEGORIES = ['structure', 'pacing', 'tone', 'dialogue', 'visual', 'performance', 'emotional', 'stakes', 'lens'];

const obj = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});
const str = (description) => ({ type: 'string', description });
const int = (description) => ({ type: 'integer', description });
const arr = (items, description) => ({ type: 'array', items, description });

const CORE_IDEA = `Kindred recommends movies by WHY someone enjoys them: structure, pacing, tone, dialogue, directing and visual style, performance style, emotional register, the kind of stakes, and the lens the story takes. It never matches on genre, setting, subject or plot surface.
Canonical example: someone loves Draft Day not because it is a football movie but because it is a ticking-clock, single-day, big-decision workplace story told through rapid phone negotiations, with competent people under pressure and a satisfying last-minute gambit. Good matches are Margin Call, Air, The Social Network, Michael Clayton, Thank You for Smoking, Argo and Molly's Game. Other sports movies are NOT good matches just because they share a sport.`;

// ---------- 1. Per-movie analysis ----------

const TRAIT = obj({
  category: { type: 'string', enum: CATEGORIES, description: 'Which craft dimension this trait describes.' },
  label: str('A short, vivid, reusable trait name of 2 to 5 words, e.g. "ticking-clock single day", "rapid-fire negotiation", "competence under pressure". Never a genre or subject.'),
  detail: str('One sentence on how this movie shows the trait.'),
});

const ANALYSIS_SCHEMA = obj({
  appeal: str('One sentence on what makes this movie satisfying to watch, in craft terms, without plot spoilers.'),
  traits: arr(TRAIT, 'Seven to ten distinctive craft traits, most defining first. Cover at least five different categories.'),
  surface: arr({ type: 'string' }, 'Genre, subject and setting labels a naive recommender would match on (e.g. "sports", "NFL", "Cleveland"). Kindred deliberately ignores these.'),
  energy: int('1 (slow, meditative) to 5 (relentless).'),
  darkness: int('1 (light, warm) to 5 (bleak, disturbing).'),
  humor: int('1 (none) to 5 (comedy first).'),
  complexity: int('1 (easy watch) to 5 (demands full attention).'),
  intensity: int('1 (calm) to 5 (edge of your seat).'),
});

function analysisPrompt(movie) {
  return {
    system: `You are a film critic and story analyst working for Kindred.\n${CORE_IDEA}\nBreak a movie down into the craft traits that explain why people enjoy it. Use consistent, reusable trait labels so traits from different movies can be compared. Be specific: "one long night, real time" beats "suspenseful".`,
    user: `Analyze this movie.\nTitle: ${movie.title} (${movie.year || 'year unknown'})\nDirected by: ${movie.directors.join(', ') || 'unknown'}\nWritten by: ${movie.writers.join(', ') || 'unknown'}\nStarring: ${movie.cast.join(', ') || 'unknown'}\nRuntime: ${movie.runtime || '?'} min\nTMDB genres: ${movie.genres.join(', ')}\nOverview: ${movie.overview}`,
  };
}

// ---------- 2. Taste fingerprint ----------

const FP_TRAIT = obj({
  category: { type: 'string', enum: CATEGORIES },
  label: str('Short trait name, 2 to 5 words. Reuse a label from the analyses where one fits.'),
  detail: str('One sentence, written to the person ("You light up when..."), explaining this taste.'),
  weight: int('3 = core to their taste, 2 = strong, 1 = a lean.'),
  evidence: arr({ type: 'string' }, 'Titles of their favorites that show this trait.'),
});

const FINGERPRINT_SCHEMA = obj({
  name: str('A 2 to 4 word name for their style, like a genre that does not exist yet, e.g. "Deadline chess" or "Slow-burn underdogs". Title case not needed. No genre words like drama or thriller.'),
  tagline: str('At most 12 words, sharp and specific, e.g. "Smart people, one impossible deadline, no wasted scenes."'),
  headline: str('One punchy sentence naming the style they love, e.g. "Smart people, one impossible deadline, all talk and no wasted scenes."'),
  summary: str('At most 40 words, written to the person, on the through-line of their taste. Plain and concrete; no list of genres.'),
  traits: arr(FP_TRAIT, 'Six to ten shared traits, strongest first. A trait must appear in at least two favorites unless it is a pinned trait.'),
  avoid: arr({ type: 'string' }, 'Short labels for craft traits they seem to dislike (from thumbs-down picks). Empty if none.'),
  coincidences: arr({ type: 'string' }, 'Genres or subjects their favorites share only by coincidence and that should not drive recommendations.'),
});

function fingerprintPrompt({ name, favorites, liked, disliked, pinned, removed }) {
  const fav = favorites.map((f) => {
    const a = f.analysis;
    const traits = a.traits.map((t) => `   - [${t.category}] ${t.label}: ${t.detail}`).join('\n');
    const note = f.note ? `\n   What ${name} said they loved: "${f.note}"` : '';
    return `* ${f.title} (${f.year})${note}\n   Appeal: ${a.appeal}\n${traits}`;
  }).join('\n\n');
  const fb = (list) => list.map((m) => `${m.title} (${m.year})`).join('; ') || 'none';
  return {
    system: `You are Kindred's taste analyst.\n${CORE_IDEA}\nFind what a person's favorite movies have in common at the level of craft. Weigh what the person said they loved above your own analysis. Ignore shared genre or subject unless the craft explains it.`,
    user: `Build ${name}'s taste fingerprint.\n\nFAVORITES:\n${fav}\n\nRecommended picks they gave a thumbs up: ${fb(liked)}\nRecommended picks they gave a thumbs down: ${fb(disliked)}\n\nTraits they pinned (keep these, reworded only if needed): ${pinned.map((t) => t.label).join('; ') || 'none'}\nTraits they removed (never include these or close variants): ${removed.join('; ') || 'none'}`,
  };
}

// ---------- 3. Recommendations ----------

const PICK = obj({
  title: str('Exact original release title.'),
  year: int('Release year, used to verify the title.'),
  why: str('One sentence, at most 30 words, written to the viewer, on why this matches. Name the craft, not the plot. Mention the surprising cross-genre leap when there is one.'),
  matched: arr({ type: 'string' }, 'Two to four trait labels, copied exactly from the fingerprint(s), that this movie delivers.'),
  for_each: arr(obj({ person: str('Person name.'), reason: str('A short clause on why this person will like it.') }), 'Only when recommending for two or more people: one entry per person. Otherwise empty.'),
  match: int('Match strength 50 to 99.'),
});

const THEME_POOL_SCHEMA = obj({
  movies: arr(obj({ title: str('Exact original release title.'), year: int('Release year.') }), 'Well-known films that clearly fit.'),
});

const RECS_SCHEMA = obj({
  picks: arr(PICK, 'Ranked best first.'),
});


// Specific story types, finer than TMDB genres. Keys are shared with the app and the TMDB keyword map.
const THEMES = {
  proving: 'Proving ground: recruits or contestants pushed through trials where not everyone makes it (like Kingsman, The Hunger Games, Ender\'s Game)',
  rivals: 'Head to head: two rivals obsessed with outdoing each other (like The Prestige, Rush, Whiplash, Ford v Ferrari)',
  ticking: 'Ticking clock: a hard deadline drives every scene',
  onenight: 'One crazy night: the whole story spirals over a single night',
  plan: 'The big plan: a heist, con or elaborate scheme, planned and pulled off',
  revenge: 'Revenge: someone wronged settling the score',
  underdog: 'Underdog rising: long odds, someone nobody believes in, climbing anyway',
  outofwater: 'Fish out of water: someone dropped into a world that isn\'t theirs',
  trapped: 'Trapped together: people stuck in one place or situation with each other',
  catmouse: 'Cat and mouse: a hunter and a hunted, each trying to outthink the other',
  bromance: 'Bromance: a friendship between men at the heart of the story',
  duo: 'Unlikely duo: two mismatched people forced to team up',
  family: 'Found family: misfits who become each other\'s people',
  mentor: 'Mentor and rookie: a seasoned pro shaping (and clashing with) a newcomer',
  genius: 'Genius at work: watching a brilliant mind solve, build or outthink',
  bleak: 'Unhappy ending: no tidy resolution; it ends in loss or tragedy',
  bittersweet: 'Bittersweet: an ending that hurts and satisfies at once',
  twist: 'Twist you didn\'t see: a reveal that changes everything you watched',
  feelgood: 'Feel-good guaranteed: you walk away happy',
  think: 'Makes you think: big questions that stay with you after',
  idiots: 'Lovable idiots: dim but big-hearted characters you root for anyway (like Dumb and Dumber, Step Brothers)',
  raunchy: 'Raunchy and loud: crude, outrageous, go-for-broke comedy (like Superbad, The Hangover)',
  deadpan: 'Deadpan and dry: understated, straight-faced humor (like The Grand Budapest Hotel, Napoleon Dynamite)',
  cringe: 'Cringe comedy: excruciatingly awkward situations you watch through your fingers (like Meet the Parents, Borat)',
  spoof: 'Spoof: parody of a genre or famous movies (like Airplane!, Hot Fuzz, Galaxy Quest)',
  workplace: 'Workplace chaos: comedy set around a job and coworkers (like Office Space, Horrible Bosses)',
  darkcomedy: 'Dark comedy: laughs from grim, twisted or morbid material (like In Bruges, Fargo)',
  actioncomedy: 'Action comedy: real action and real jokes (like The Nice Guys, Rush Hour, 21 Jump Street)',
  romcom: 'Rom-com with bite: a romantic comedy that is actually sharp and funny (like When Harry Met Sally, Crazy, Stupid, Love)',
  quotable: 'Endlessly quotable: lines people still repeat years later (like Anchorman, The Big Lebowski, Mean Girls)',
};

const MOODS = {
  tense: 'edge-of-the-seat tension',
  smart: 'smart and talky, dense with sharp dialogue',
  funny: 'genuinely funny',
  heart: 'emotional and moving, something to feel',
  mind: 'mind-bending, rewards close attention',
  dark: 'dark, gritty, morally grey',
  cozy: 'light, warm, comforting, low effort',
  twisty: 'full of twists and reveals',
  epic: 'big, sweeping, spectacular scale',
  romantic: 'romantic at its core',
  uplifting: 'uplifting and inspiring, leaves you buzzing',
  scary: 'scary or creepy',
  fast: 'fast-paced, no slow stretches',
  slowburn: 'a patient slow burn that pays off',
};
const ERAS = { '80s': [1980, 1989], '90s': [1990, 1999], '00s': [2000, 2009], '10s': [2010, 2019], '20s': [2020, 2029], classic: [1900, 1979] };
const DISCOVERY = {
  popular: 'Favor well-known crowd-pleasers most people have heard of.',
  gems: 'Only under-seen hidden gems: skip the obvious, famous titles.',
};

function fingerprintBlock(p) {
  const fp = p.fingerprint;
  if (!fp) {
    const favs = (p.favorites || []).map((f) => `${f.title} (${f.year})`).join('; ');
    return `${p.name} has no taste fingerprint yet. Go by tonight's choices${favs ? ` and these movies they love: ${favs}` : ''}.`;
  }
  const traits = fp.traits.map((t) => `  - [${t.category}] ${t.label} (weight ${t.weight}): ${t.detail}`).join('\n');
  const favs = p.favorites.map((f) => `${f.title} (${f.year})`).join('; ');
  return `${p.name}'s fingerprint: "${fp.headline}"\n${fp.summary}\nTraits:\n${traits}\nAvoid: ${(fp.avoid || []).join('; ') || 'nothing noted'}\nCoincidental genres to ignore: ${(fp.coincidences || []).join('; ') || 'none'}\nTheir favorites: ${favs}`;
}

const GENRES = ['Action', 'Adventure', 'Animation', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy', 'History', 'Horror', 'Music', 'Mystery', 'Romance', 'Science Fiction', 'Thriller', 'War', 'Western'];

function refBlock(r) {
  const traits = (r.traits || []).slice(0, 6).map((t) => `    - [${t.category}] ${t.label}`).join('\n');
  return `  * ${r.title} (${r.year})${r.appeal ? `: ${r.appeal}` : ''}${traits ? `\n${traits}` : ''}`;
}

/** One person's choices for tonight, used by Tonight searches and live Together sessions. */
function wantsLines(w, who) {
  const out = [];
  if (w.moods && w.moods.length) out.push(`${who} mood: ${w.moods.map((m) => MOODS[m]).join(' AND ')}.`);
  if (w.genres && w.genres.length) out.push(`${who} genre pick: ${w.genres.join(' or ')}.`);
  if (w.themes && w.themes.length) out.push(`${who} story type: ${w.themes.map((k) => THEMES[k]).join(' AND ')}.`);
  if (w.refs && w.refs.length) out.push(`${who} reference movies (match their feel and craft, not their plot or subject; never recommend these titles):\n${w.refs.map(refBlock).join('\n')}`);
  return out;
}

function recommendPrompt({ actors = [], cast = null, actorVibe = false, englishOnly = false, recentlyShown = [], nudity = null, people, count, moods = [], genres = [], themes = [], refs = [], duel = [], eras = [], discovery, maxRuntime, minYear, services, exclude }) {
  const together = people.length > 1;
  const constraints = [];
  if (moods.length) constraints.push(`Tonight's mood: ${moods.map((m) => MOODS[m]).join(' AND ')}. Every pick must satisfy ALL of these at once while still matching the fingerprint.`);
  if (genres.length) constraints.push(`They chose these genres for tonight, so every pick should belong to at least one: ${genres.join(', ')}. Inside that, still match on craft.`);
  if (themes.length) constraints.push(`They want this specific kind of story, so every pick must clearly be one (from any genre unless genres are set above): ${themes.map((k) => THEMES[k]).join(' AND ')}. Say in "why" how it delivers that.`);
  if (refs.length) constraints.push(`Tonight they want something with the feel of these reference movies. Work out what they share in craft and deliver that; never recommend these titles:\n${refs.map(refBlock).join('\n')}`);
  if (duel.length) constraints.push(`They just played a head-to-head game: shown two movies at a time, they picked the one that pulled them in more. Read the pattern in what won and what lost (pacing, tone, scale, structure, how dark or light, how talky or visual), not the plots. Recommend fresh movies that fit the winners' side of that pattern and say in "why" which choices pointed there. Never recommend any of these titles:\n${duel.map((d) => `- chose ${d.win.title} (${d.win.year || '?'}) over ${d.lose.title} (${d.lose.year || '?'})`).join('\n')}`);
  for (const p of people) if (p.wants) constraints.push(...wantsLines(p.wants, `${p.name}'s`));
  if (together && people.some((p) => p.wants)) constraints.push('Each person filled in their own choices separately. Find picks that honor both sets of choices at once; when they conflict, find the movie that bridges them and say how in for_each.');
  if (cast && cast.length) constraints.push(`They want movies starring: ${actors.map((a) => a.name).join(', ')}. Choose ONLY from this list of their films (title, year, which chosen actors are in it), using the exact title. Favor films with more of the chosen actors together, then the best fit for the rest of this search. Name the actor(s) in "why".\n${cast.map((c) => `- ${c.title} (${c.year}) [${c.actors.join(', ')}]`).join('\n')}`);
  if (actorVibe && actors.length) constraints.push(`They like the vibe of these actors: ${actors.map((a) => a.name).join(', ')}. Work out what their best-known work shares (the kinds of characters, tone, energy, the films they choose) and recommend movies with that feel. Films with or without these actors are both fine: mix in some they star in alongside others that carry the same feel. Say in "why" which actor's vibe it carries.`);
  if (eras.length) constraints.push(`Only movies released in: ${eras.map((e) => `${ERAS[e][0]}-${ERAS[e][1]}`).join(' or ')}.`);
  if (discovery && DISCOVERY[discovery]) constraints.push(DISCOVERY[discovery]);
  if (nudity === 'yes') constraints.push('Content filter: only mainstream theatrical films that contain on-screen nudity (as listed in parental guides). Only include a film if you are confident it does.');
  if (nudity === 'no') constraints.push('Content filter: leave out any film with on-screen nudity (as listed in parental guides). When unsure about a film, leave it out.');
  if (maxRuntime) constraints.push(`Runtime must be ${maxRuntime} minutes or less.`);
  if (englishOnly) constraints.push('Only English-language movies (original language English).');
  if (minYear) constraints.push(`Only movies released in ${minYear} or later.`);
  if (services && services.length) constraints.push(`Strongly prefer movies currently streaming in the US on: ${services.join(', ')}. Availability is verified afterwards, so suggest extra options.`);
  return {
    system: `You are Kindred's recommender.\n${CORE_IDEA}\nRecommend real, released feature films that match the viewer's fingerprint on craft. Range across genres, decades and countries: unless tonight's genres are fixed, at least half the picks should come from a different genre than most of their favorites. Mix well-known titles with under-seen gems: roughly a third familiar, the rest less obvious. Don't settle for the first titles that come to mind; dig wider every time. Never recommend a movie only because it shares a subject, star or genre with a favorite. Keep "why" to one tight sentence.`,
    user: `${together ? `Find movies that ${people.map((p) => p.name).join(' and ')} will BOTH enjoy. Favor the overlap of their fingerprints; a pick must deliver at least one core trait for each person (or honor their choices tonight, for anyone without a fingerprint) and nothing either one avoids.` : `Find movies for ${people[0].name}.`}\n\n${people.map(fingerprintBlock).join('\n\n')}\n\n${constraints.join('\n')}\n\nDo not suggest any of these (already seen, rated or saved): ${exclude.join('; ') || 'none'}\n\n${recentlyShown.length ? `Recently shown to them in other searches, so avoid these too and find different movies: ${recentlyShown.join('; ')}\n\n` : ''}Return ${count} picks.`,
  };
}

module.exports = {
  CATEGORIES, MOODS, THEMES, ERAS, DISCOVERY, GENRES,
  ANALYSIS_SCHEMA, FINGERPRINT_SCHEMA, RECS_SCHEMA, THEME_POOL_SCHEMA,
  analysisPrompt, fingerprintPrompt, recommendPrompt,
};

# Kindred

Movie recommendations matched on **why** you love a movie (pacing, structure, tone, directing, dialogue), never on genre or subject.

Loved *Draft Day*? Other sites hand you more football movies. Kindred sees a one-day, ticking-clock, big-decision workplace story and finds *Margin Call*, *Argo*, *The Social Network* and *Molly's Game*.

## How it works

1. **Pick 5 to 20 favorites** from a poster grid or TMDB autocomplete. Optionally say what you loved about each.
2. **Trait breakdown.** Claude breaks each movie into craft traits (structure, pacing, tone, dialogue, directing, performance, feeling, stakes, lens). Each movie is analyzed once and cached in Firestore for every user.
3. **Taste fingerprint.** Claude finds the traits your favorites share. You can pin, reweight, remove or add traits.
4. **Recommendations** across any genre, each with a "why" and the traits it matches. TMDB verifies every pick is real and fills in posters, runtime and where it streams.
5. **Thumbs up/down** feed back in: every 3 ratings, the fingerprint is rebuilt.

Tabs: **Taste** (picker + fingerprint), **Discover**, **Tonight** (mood, runtime, who's watching, your streaming services), **Together** (blend two people's fingerprints).

## Stack

- `public/`: installable PWA, vanilla ES modules, no build step. Firebase web config is read from Hosting's `/__/firebase/init.json`, so no keys are in the repo.
- `functions/`: Cloud Functions (Node 22, callable): `search`, `starter`, `providers`, `analyze`, `fingerprint`, `recommend`. Claude (`claude-opus-5-5`, structured JSON outputs) and TMDB keys live in Secret Manager.
- Firestore: `users/{uid}` (streaming services, usage), `users/{uid}/people/{personId}` (favorites, fingerprint, feedback), `movies/{tmdbId}` (shared TMDB + trait analysis cache, read-only to clients).
- `.github/workflows/deploy.yml`: on push to `main`, runs `node --check`, then deploys Hosting, Functions and Firestore rules.

## One-time setup

1. **Firebase project** at https://console.firebase.google.com
   - Upgrade to the **Blaze** plan (Cloud Functions and Secret Manager require it; light personal use stays in the free tier).
   - **Firestore**: create a database (production mode).
   - **Authentication**: enable **Anonymous** and **Google** sign-in.
   - **Project settings > General**: add a **Web app** (needed for `/__/firebase/init.json`).
2. **Service account** for GitHub Actions: Google Cloud console > IAM > Service accounts > create one, grant it **Owner** on the project (simplest; a tighter set is Firebase Admin, Cloud Functions Admin, Cloud Run Admin, Service Account User, Secret Manager Admin, Artifact Registry Administrator, Service Usage Admin), then create a JSON key.
3. **GitHub repo > Settings > Secrets and variables > Actions**
   - Secrets: `FIREBASE_SERVICE_ACCOUNT` (the whole JSON key), `TMDB_KEY` (TMDB API Read Access Token or v3 key), `ANTHROPIC_API_KEY`.
   - Variable (optional): `FIREBASE_PROJECT_ID` (defaults to `endlessmovies`).
4. Push to `main` (or run the workflow by hand). The workflow copies the API keys into Secret Manager and deploys.

## Local development

```bash
cd functions && npm install && cd ..
firebase emulators:start   # needs Java 25+; put keys in functions/.secret.local
```

## Cost guardrails

- Each movie is analyzed once, ever, and shared across users.
- Each signed-in user is capped at 120 Claude calls a day (`DAILY_CLAUDE_LIMIT` in `functions/index.js`).

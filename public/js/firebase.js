// Firebase wiring. Config comes from Firebase Hosting's reserved /__/firebase/init.json,
// so no project keys are committed to the repo.
const V = '13.5.1';
const { initializeApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
const authMod = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
const fs = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
const fnMod = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-functions.js`);

const config = await fetch('/__/firebase/init.json').then((r) => {
  if (!r.ok) throw new Error('Firebase config not found. Serve the app with Firebase Hosting or the emulator.');
  return r.json();
});

export const app = initializeApp(config);
export const auth = authMod.getAuth(app);
export const db = fs.initializeFirestore(app, {
  localCache: fs.persistentLocalCache({ tabManager: fs.persistentMultipleTabManager() }),
});
const functions = fnMod.getFunctions(app, 'us-central1');

if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
  authMod.connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  fs.connectFirestoreEmulator(db, '127.0.0.1', 8080);
  fnMod.connectFunctionsEmulator(functions, '127.0.0.1', 5001);
}

export const F = fs;

/** Resolves with the signed-in user, signing in anonymously the first time. */
export function ready() {
  return new Promise((resolve, reject) => {
    const stop = authMod.onAuthStateChanged(auth, async (user) => {
      if (user) { stop(); resolve(user); return; }
      try { await authMod.signInAnonymously(auth); } catch (e) { stop(); reject(e); }
    });
  });
}

/** Keep an anonymous profile by linking it to Google; falls back to signing in if the Google account already exists. */
export async function linkGoogle() {
  const provider = new authMod.GoogleAuthProvider();
  try {
    await authMod.linkWithPopup(auth.currentUser, provider);
    return 'linked';
  } catch (e) {
    if (e.code === 'auth/credential-already-in-use') {
      await authMod.signInWithPopup(auth, provider);
      return 'switched';
    }
    throw e;
  }
}

export async function signOut() {
  await authMod.signOut(auth);
  location.reload();
}

const callables = {};
/** Call a Cloud Function by name and return its data. */
export async function call(name, data = {}, timeout = 540000) {
  callables[name] ||= fnMod.httpsCallable(functions, name, { timeout });
  // Make sure there is a signed-in user (guests sign in anonymously) before calling.
  if (!auth.currentUser) await ready();
  try {
    return (await callables[name](data)).data;
  } catch (e) {
    // A stale or missing sign-in token (seen on iPhone Safari after the app sits in the background):
    // refresh the token, or sign in again, and retry once.
    if (e?.code !== 'functions/unauthenticated') throw e;
    if (auth.currentUser) await auth.currentUser.getIdToken(true).catch(() => {});
    else await ready();
    return (await callables[name](data)).data;
  }
}

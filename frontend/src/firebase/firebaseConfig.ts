import { Capacitor } from "@capacitor/core";
import { FirebaseAuthentication } from "@capacitor-firebase/authentication";
import { initializeApp } from "firebase/app";
import {
  browserLocalPersistence, indexedDBLocalPersistence, connectAuthEmulator, createUserWithEmailAndPassword,
  getAuth, GoogleAuthProvider, initializeAuth, OAuthProvider,
  reauthenticateWithPopup, revokeAccessToken,
  sendPasswordResetEmail, signInWithCredential, signInWithEmailAndPassword,
  signInWithPopup, type User,
} from "firebase/auth";
import {
  connectFirestoreEmulator, initializeFirestore, persistentLocalCache,
  persistentMultipleTabManager,
} from "firebase/firestore";

const emulate = import.meta.env.DEV && import.meta.env.VITE_USE_EMULATORS === "true";
const configured = !!(import.meta.env.VITE_FIREBASE_API_KEY && import.meta.env.VITE_FIREBASE_PROJECT_ID && import.meta.env.VITE_FIREBASE_APP_ID);
const app = initializeApp(emulate || !configured ? {
  apiKey: "demo-only", projectId: "demo-hsk", appId: "demo-hsk", authDomain: "localhost",
} : {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
});
const native = Capacitor.isNativePlatform();
const android = Capacitor.getPlatform() === "android";
export const auth = native ? initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] }) : getAuth(app);
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
if (emulate) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
}

function checkLogin() {
  if (!configured && !emulate) throw new Error("Sign-in is unavailable in this build. You can study as a guest.");
  if (!navigator.onLine) throw new Error("Connect to the internet to sign in. Guest study works offline.");
}

export async function signInWithGoogle() {
  checkLogin();
  if (!native) return signInWithPopup(auth, new GoogleAuthProvider());
  const { credential } = android
    ? await FirebaseAuthentication.signInWithGoogle({ useCredentialManager: true, skipNativeAuth: true })
        .catch((error) => {
          if (/\bno credentials? available\b|\bNoCredentialException\b/i.test(error?.message ?? error)) {
            throw new Error("No Google account was available. Add or check your Google account in Android Settings, then try again or sign in with email.");
          }
          throw error;
        })
    : await FirebaseAuthentication.signInWithGoogle();
  if (!credential?.idToken) throw new Error("Google did not finish signing in. Please try again.");
  return signInWithCredential(auth, GoogleAuthProvider.credential(credential.idToken));
}

const apple = new OAuthProvider("apple.com");
async function appleCredential() {
  const { credential } = await FirebaseAuthentication.signInWithApple();
  if (!credential?.idToken || !credential.nonce) throw new Error("Apple did not finish signing in. Please try again.");
  return apple.credential({ idToken: credential.idToken, rawNonce: credential.nonce });
}

export async function signInWithApple() {
  checkLogin();
  if (!native) return signInWithPopup(auth, apple);
  if (android) {
    // Android's OAuth activity signs in to native Firebase even when
    // skipNativeAuth is set. Only the JS session should survive the handoff.
    try {
      return await signInWithCredential(auth, await appleCredential());
    } finally {
      await FirebaseAuthentication.signOut();
    }
  }
  return signInWithCredential(auth, await appleCredential());
}

export async function disconnectApple(user: User) {
  if (!user.providerData.some((p) => p.providerId === "apple.com")) return;
  if (native) {
    // Reauthenticate the same owner for revocation. Android returns an
    // OAuth access token, while iOS uses the Apple authorization code.
    try {
      const result = await FirebaseAuthentication.signInWithApple({ skipNativeAuth: false });
      const token = android ? result.credential?.accessToken : result.credential?.authorizationCode;
      if (!token || auth.currentUser !== user || result.user?.uid !== user.uid)
        throw new Error("Use the Apple account linked to this profile. No study data was deleted.");
      await FirebaseAuthentication.revokeAccessToken({ token });
    } finally {
      await FirebaseAuthentication.signOut();
    }
  } else {
    const result = await reauthenticateWithPopup(user, apple);
    const token = OAuthProvider.credentialFromResult(result)?.accessToken;
    if (!token) throw new Error("Apple authorization failed. No study data was deleted.");
    await revokeAccessToken(auth, token);
  }
}

export async function signOutProviders() {
  await auth.signOut();
  if (native) await FirebaseAuthentication.signOut().catch(() => {});
}

export async function signInWithEmail(email: string, password: string) {
  checkLogin();
  return signInWithEmailAndPassword(auth, email.trim(), password);
}
export async function registerWithEmail(email: string, password: string) {
  checkLogin();
  return createUserWithEmailAndPassword(auth, email.trim(), password);
}
export async function resetPassword(email: string) {
  checkLogin();
  try {
    await sendPasswordResetEmail(auth, email.trim());
  } catch (error) {
    if ((error as { code?: string }).code !== "auth/user-not-found") throw error;
  }
}

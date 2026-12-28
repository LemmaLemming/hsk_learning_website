import {
  doc, getDoc, getDocFromCache, setDoc, updateDoc, serverTimestamp,
} from "firebase/firestore";
import type { StudyUser } from "../contexts/AuthContext";
import { db } from "../firebase/firebaseConfig";
import {
  DEFAULT_VISIBLE_FIELDS, DEFAULT_FLASHCARD_FRONT_FIELDS,
  DEFAULT_FLASHCARD_BACK_FIELDS, PAGE_SIZES, type UserPreferences,
} from "../types";
import { guestStore, GUEST_UID } from "./guestStore";
import { cachedRead } from "./setData";

export function userDocRef(uid: string) {
  return doc(db, "users", uid);
}
export type UserPrefUpdate = Partial<Omit<UserPreferences, "createdAt" | "updatedAt" | "displayName">>;

function preferences(user: StudyUser, data?: Partial<UserPreferences>): UserPreferences {
  const now = new Date().toISOString();
  return {
    displayName: (data?.displayName || user.displayName || user.email || "User").slice(0, 100),
    characterType: data?.characterType === "traditional" ? "traditional" : "simplified",
    visibleFields: data?.visibleFields ?? DEFAULT_VISIBLE_FIELDS,
    flashcardFrontFields: data?.flashcardFrontFields ?? DEFAULT_FLASHCARD_FRONT_FIELDS,
    flashcardBackFields: data?.flashcardBackFields ?? DEFAULT_FLASHCARD_BACK_FIELDS,
    pageSize: PAGE_SIZES.some(n => n === data?.pageSize) ? data!.pageSize! : 50,
    onboardingComplete: data?.onboardingComplete ?? false,
    occupation: data?.occupation ?? null,
    targetLevels: data?.targetLevels ?? [],
    hasSeenCreateSetTutorial: data?.hasSeenCreateSetTutorial ?? false,
    createdAt: data?.createdAt ?? now,
    updatedAt: data?.updatedAt ?? now,
  };
}

export async function getOrCreateUserDoc(user: StudyUser, onCache?: (prefs: UserPreferences) => void) {
  if (user.uid === GUEST_UID) {
    const stored = await guestStore.prefs();
    const data = preferences(user, stored);
    if (!stored) return guestStore.savePrefs(data);
    return data;
  }
  const ref = userDocRef(user.uid);
  return cachedRead(async () => {
    const snap = await getDocFromCache(ref);
    return snap.exists() ? preferences(user, snap.data()) : undefined;
  }, async () => {
    const snap = await getDoc(ref);
    const data = preferences(user, snap.data());
    if (!snap.exists()) {
      await setDoc(ref, { ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    } else {
      const missing = Object.entries(data).filter(([key]) => snap.get(key) === undefined);
      if (missing.length) await setDoc(ref, Object.fromEntries(missing), { merge: true });
    }
    return data;
  }, onCache);
}

export async function updateUserPreferences(uid: string, prefs: UserPrefUpdate) {
  if (uid === GUEST_UID) {
    return guestStore.patchPrefs(prefs);
  }
  await updateDoc(userDocRef(uid), { ...prefs, updatedAt: serverTimestamp() });
}

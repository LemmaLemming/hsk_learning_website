import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import { auth, signOutProviders } from "../firebase/firebaseConfig";
import { guestStore, GUEST_UID } from "../services/guestStore";
import { importGuestSets } from "../services/setService";

export type StudyUser = Pick<User, "uid" | "displayName" | "email">;
const guest: StudyUser = { uid: GUEST_UID, displayName: "Guest", email: null };

interface AuthContextValue {
  user: StudyUser | null;
  loading: boolean;
  isGuest: boolean;
  signOut: () => Promise<void>;
  continueAsGuest: () => Promise<void>;
  syncError: string | null;
  retryImport: () => void;
}
const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<StudyUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncError, setError] = useState<string | null>(null);
  const [attempt, retry] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const stop = onAuthStateChanged(auth, async (account) => {
      const id = ++generation.current;
      const active = () => generation.current === id;
      setLoading(true);
      setUser(null);
      setError(null);
      try {
        const [inGuestSession, owner] = await Promise.all([guestStore.session(), guestStore.importOwner()]);
        if (!active()) return;
        if (account) {
          // Import the active guest session, or finish an interrupted import
          // under its original owner. Never attach a signed-out guest's data
          // to an unrelated account merely because Firebase restored a login.
          if (inGuestSession || owner) await importGuestSets(account.uid);
          if (!active()) return;
          await guestStore.setSession(false);
        }
        if (active()) setUser(account ?? (inGuestSession && !owner ? guest : null));
      } catch (error) {
        if (active()) setError((error as Error).message || "Could not open your study data. Retry or sign out.");
      } finally {
        if (active()) setLoading(false);
      }
    });
    return () => { ++generation.current; stop(); };
  }, [attempt]);

  async function signOut() {
    await guestStore.setSession(false);
    ++generation.current;
    await signOutProviders();
    setUser(null);
    setError(null);
    setLoading(false);
  }
  async function continueAsGuest() {
    if (auth.currentUser || await guestStore.importOwner()) {
      throw new Error("Finish the pending import with the original account before studying as a guest.");
    }
    await guestStore.setSession(true);
    ++generation.current;
    setUser(guest);
    setError(null);
    setLoading(false);
  }
  return (
    <AuthContext.Provider value={{ user, loading, isGuest: user?.uid === GUEST_UID,
      syncError, retryImport: () => retry(n => n + 1), signOut, continueAsGuest }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within an AuthProvider");
  return ctx;
}

import { Link } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { useState } from "react";
import { discardProgress } from "../services/studyProgress";
import { deleteUser, getIdTokenResult, type User } from "firebase/auth";
import { collection, doc, getDocsFromServer, writeBatch } from "firebase/firestore";
import { useAuth } from "../contexts/AuthContext";
import { auth, db, disconnectApple } from "../firebase/firebaseConfig";

const address = "lemma_lemming@proton.me";
const contact = <a href={"mailto:" + address}>{address}</a>;

export function LegalLinks() {
  return <nav className="legal-links" aria-label="Information">
    <Link to="/privacy">Privacy policy</Link>
    <Link to="/support">Support</Link>
    <Link to="/account-deletion">Delete account</Link>
  </nav>;
}

export function Information({ page }: {page: "privacy" | "support" | "deletion"}) {
  return <main className="information-page">
    <Link to="/dashboard">← HSK Learner</Link>
    {page === "privacy" && <>
      <h1>Privacy policy</h1>
      <p>Howard Chen operates HSK Learner for learners aged 13 and older. Updated December 28, 2026.</p>
      <h2>Guest study</h2>
      <p>Guest sets, progress and settings stay on this device. When you choose Sign in &amp; sync, the app imports your guest sets and progress into your account. Uninstalling the app or clearing its storage can erase local data.</p>
      <h2>Accounts</h2>
      <p>Firebase Authentication processes sign-in information. Firebase stores your user ID, preferences, onboarding answers, sets and progress so you can study across devices. Google and Apple handle their own sign-ins. We never receive your Google or Apple password.</p>
      <h2>Service providers</h2>
      <p>Google Firebase provides account services and Vercel hosts the website. They may process technical requests for operation and security. The mobile app does not initialize Firebase Analytics.</p>
      <p>Google AdMob may show a banner while you study flashcards online. Requests are non-personalized. Ad services may still process IP addresses, device information, diagnostics and ad interactions. See Settings for advertising privacy choices where available.</p>
      <p><a href="https://policies.google.com/privacy">Google privacy policy</a> · <a href="https://vercel.com/legal/privacy-policy">Vercel privacy policy</a></p>
      <h2>Retention and contact</h2>
      <p>Account data remains until you delete it. <Link to="/account-deletion">Account deletion</Link> removes your account and its study data from the active database. Providers apply their own retention policies to logs and backups. We keep support correspondence in the support mailbox to handle your request.</p>
      <p>Contact {contact} for access, corrections, deletion of data or support messages, and privacy questions. We do not target children under 13. Please report any account information provided by a child under 13 to the same address. We post changes to this policy here with a new date.</p>
    </>}
    {page === "support" && <>
      <h1>HSK Learner support</h1>
      <p>For help or feedback, email Howard Chen at {contact}. Include the device, app version and what happened. Keep passwords and sign-in codes private.</p>
      <h2>Offline study</h2>
      <p>The {Capacitor.getPlatform() === "android" ? "Android" : "iOS"} app includes all levels. Continue as guest to study on this device. Signing in and importing sets require internet access.</p>
      <p><a href="/credits.html">Dictionary sources and licenses</a></p>
    </>}
    {page === "deletion" && <>
      <h1>Delete your HSK Learner account</h1>
      <p>Sign in, open Settings and choose “Delete account and study data”. Confirm to permanently remove your account, preferences, sets and progress. You may need to sign in again first.</p>
      <h2>Request deletion by email</h2>
      <p>Email {contact} with the subject “HSK Learner account deletion” and the account email address. Howard Chen will verify ownership. You can request deletion of individual records or support emails. Never include your password. Provider logs and backups follow provider retention policies.</p>
      <h2>Guest study</h2>
      <p>Uninstall the app or clear its storage to remove local guest data. This leaves your cloud account intact.</p>
    </>}
    <LegalLinks />
  </main>;
}

async function ensureRecentLogin(user: User) {
  const age = Date.now() - Date.parse((await getIdTokenResult(user, true)).authTime);
  if (!Number.isFinite(age) || age < -60000 || age > 240000) {
    throw new Error("Please sign out and sign back in before deleting your account.");
  }
}

async function deleteAccount() {
  const user = auth.currentUser;
  if (!user || !navigator.onLine) throw new Error("Connect and sign in before deleting your account.");
  await ensureRecentLogin(user);
  const profile = doc(db, "users", user.uid);
  const sets = await getDocsFromServer(collection(profile, "sets"));
  await disconnectApple(user);
  // Native confirmation may have taken several minutes. Check again before deleting any data.
  await ensureRecentLogin(user);
  const remaining = [...sets.docs.map(snapshot => snapshot.ref), profile];
  while (remaining.length) {
    if (auth.currentUser !== user) throw new Error("Account changed. Sign in again.");
    const batch = writeBatch(db);
    for (const ref of remaining.splice(0, 400)) batch.delete(ref);
    await batch.commit();
  }
  await deleteUser(user);
  await discardProgress(user.uid);
}

export function AccountSettings() {
  const { isGuest, signOut } = useAuth();
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");
  if (isGuest) return <p className="account-settings">Guest sets stay on this device. Use Sign in &amp; sync to import them.</p>;
  const remove = async () => {
    if (!window.confirm("Permanently delete this account, all sets and progress? This cannot be undone.")) return;
    setDeleting(true);
    setError("");
    try {
      await deleteAccount();
      await signOut();
    } catch (e) {
      setError((e as Error).message);
    } finally { setDeleting(false); }
  };
  return <section className="account-settings">
    <h3>Account</h3>
    <button className="retro-btn" disabled={deleting} onClick={remove}>
      {deleting ? "Deleting…" : "Delete account and study data"}
    </button>
    {error && <p role="alert">{error}</p>}
  </section>;
}

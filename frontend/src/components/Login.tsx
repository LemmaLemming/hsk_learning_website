import { useState } from "react";
import { LegalLinks } from "./Information";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import {
  signInWithGoogle, signInWithApple, resetPassword,
  signInWithEmail,
  registerWithEmail,
} from "../firebase/firebaseConfig";
import { useAuth } from "../contexts/AuthContext";

const CATS = `       /\\_/\\     /\\_/\\     /\\_/\\
      ( o.o )   ( o.o )   ( o.o )
       > ^ <     > ^ <     > ^ <
      /|   |\\   /|   |\\   /|   |\\
     (_|   |_) (_|   |_) (_|   |_)`;

function loginError(error: unknown) {
  const { code, message } = error as { code?: string; message?: string };
  if (/cancell?ed|AuthorizationError error 1001/i.test(message ?? "")) return "Sign-in cancelled.";
  if (/AuthenticationServices|AuthorizationError/i.test(message ?? "")) {
    return "Apple sign-in could not finish. Check your Apple Account in Settings or try another sign-in method.";
  }
  switch (code) {
    case "auth/invalid-email": return "Enter a valid email address.";
    case "auth/email-already-in-use": return "This email is already registered. Sign in or reset your password.";
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found": return "Check your email and password, then try again.";
    case "auth/weak-password": return "Choose a stronger password with at least 6 characters.";
    case "auth/too-many-requests": return "Too many attempts. Wait a while before trying again.";
    case "auth/network-request-failed": return "Check your internet connection and try again.";
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request": return "Sign-in cancelled.";
    default: return !code && message && !message.includes("Firebase") ? message : "Could not sign in. Please try again.";
  }
}

export default function Login() {
  const { user, isGuest, loading, signOut, continueAsGuest, syncError, retryImport } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  if (loading) return <p className="loading" role="status">Opening your study data…</p>;
  if (user && !(isGuest && params.get("link") === "1")) return <Navigate to="/dashboard" replace />;

  async function run(operation: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    try { await operation(); }
    catch (e) { setError(loginError(e)); }
    finally { setBusy(false); }
  }

  async function register() {
    if (regPassword !== confirm) throw new Error("Passwords do not match. Please try again.");
    if (regPassword.length < 6) throw new Error("Password must be at least 6 characters long.");
    await registerWithEmail(regEmail, regPassword);
  }

  async function forgot() {
    if (!email.trim()) throw new Error("Enter your email above to reset your password.");
    await resetPassword(email);
    setNotice("If this address has an account, look for a password reset email.");
  }

  if (syncError) return <main className="login-page">
    <h1>Study data unavailable</h1>
    <p role="alert">{syncError}</p>
    <button className="retro-btn" onClick={retryImport}>Retry</button>
    <button className="retro-btn" onClick={() => run(signOut)}>Sign out</button>
    {error && <p role="alert">{error}</p>}
  </main>;

  return <main className="login-page">
    <pre className="ascii-cats" aria-hidden>{CATS}</pre>
    <h1>=== HSK Learner ===</h1>
    <p className="login-sub">Your retro guide to all 1–9 HSK levels.</p>
    <section className="guest-entry">
      <button className="retro-btn primary" disabled={busy} onClick={() => run(async () => {
        if (!isGuest) await continueAsGuest();
        navigate("/dashboard", { replace: true });
      })}>Continue as guest</button>
      <p>{isGuest ? "Signing in will move your guest sets and progress into that account." :
        "Study offline. Guest sets and progress stay on this device until you sign in to sync."}</p>
    </section>
    <form onSubmit={e => {e.preventDefault(); void run(() => signInWithEmail(email, password));}}>
      <fieldset disabled={busy}>
        <legend>Login</legend>
        <label htmlFor="login-email">Email</label>
        <input required id="login-email" className="retro-input" type="email" autoComplete="username" autoCapitalize="none"
          placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} />
        <label htmlFor="login-password">Password</label>
        <input required id="login-password" className="retro-input" type="password" autoComplete="current-password"
          value={password} onChange={e => setPassword(e.target.value)} />
        <div className="auth-actions">
          <button className="retro-btn" type="submit" disabled={!email.trim() || !password}>[ Sign In ]</button>
          <button className="retro-btn" type="button" onClick={() => run(forgot)}>Forgot password?</button>
        </div>
      </fieldset>
    </form>
    {notice && <p role="status">{notice}</p>}
    {error && <p className="error" role="alert" ref={node => {node?.scrollIntoView({block:"nearest"});}}>{error}</p>}
    <div className="auth-actions provider-buttons">
      <button className="retro-btn apple-sign-in" disabled={busy} onClick={() => run(signInWithApple)}>Sign in with Apple</button>
      <button className="retro-btn google-btn" aria-label="Sign in with Google" disabled={busy} onClick={() => run(signInWithGoogle)}>
        <img src="/old_google_button.png" alt="Google" className="google-logo" /> Sign in
      </button>
    </div>
    <form onSubmit={e => {e.preventDefault(); void run(register);}}>
      <fieldset disabled={busy}>
        <legend>New User? Register</legend>
        <label htmlFor="reg-email">Email</label>
        <input id="reg-email" className="retro-input" type="email" required autoComplete="email" autoCapitalize="none"
          placeholder="you@example.com" value={regEmail} onChange={e => setRegEmail(e.target.value)} />
        <label htmlFor="reg-password">Password</label>
        <input id="reg-password" className="retro-input" type="password" required autoComplete="new-password"
          placeholder="at least 6 characters" value={regPassword} onChange={e => setRegPassword(e.target.value)} />
        <label htmlFor="reg-confirm">Confirm password</label>
        <input id="reg-confirm" className="retro-input" type="password" required autoComplete="new-password"
          value={confirm} onChange={e => setConfirm(e.target.value)} />
        <button className="retro-btn" type="submit" disabled={!regEmail.trim() || !regPassword || !confirm}>[ Register ]</button>
      </fieldset>
    </form>
    <LegalLinks />
    <p className="login-footer">© 2026 HSK Learner</p>
  </main>;
}

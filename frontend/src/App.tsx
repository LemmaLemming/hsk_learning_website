import { useEffect, useState } from "react";
import { useAuth } from "./contexts/AuthContext";
import { useAndroidNavigation } from "./hooks/useAndroidBack";
import { syncStudyProgress } from "./services/studyProgress";
import { Information } from "./components/Information";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import Login from "./components/Login";
import ProtectedRoute from "./components/ProtectedRoute";
import SetList from "./pages/SetList";
import Onboarding from "./pages/Onboarding";
import CreateSet from "./pages/CreateSet";
import SetDetail from "./pages/SetDetail";

export default function App() {
  const { pathname } = useLocation();
  const { user, isGuest } = useAuth();
  useAndroidNavigation(isGuest);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("offline", update);
    window.addEventListener("online", update);
    return () => {
      window.removeEventListener("offline", update);
      window.removeEventListener("online", update);
    };
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => {
    let active = true;
    setFailed(false);
    if (!user || isGuest || !online) return;
    // An edit may still be local when the user leaves a set or backgrounds
    // iOS. Recheck on navigation and foreground even if Wi-Fi stayed up.
    const resume = () => {
      if (document.hidden) return;
      syncStudyProgress(user.uid).then(
        () => { if (active) setFailed(false); },
        () => { if (active) setFailed(true); }
      );
    };
    resume();
    document.addEventListener("visibilitychange", resume);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", resume);
    };
  }, [user, isGuest, online, retry, pathname]);
  return <>
    {failed && <aside className="connection-status" role="alert">Could not sync study progress.{" "}
      <button className="retro-btn" onClick={() => setRetry(n => n + 1)}>Retry</button>
    </aside>}
    {!online && <aside role="status" className="connection-status">Offline · sign-in and sync need a connection</aside>}
    <Routes>
      <Route path="/privacy" element={<Information page="privacy" />} />
      <Route path="/support" element={<Information page="support" />} />
      <Route path="/account-deletion" element={<Information page="deletion" />} />
      <Route path="/login" element={<Login />} />
      <Route
        path="/dashboard"
        element={
          <ProtectedRoute>
            <SetList />
          </ProtectedRoute>
        }
      />
      <Route
        path="/onboarding"
        element={
          <ProtectedRoute>
            <Onboarding />
          </ProtectedRoute>
        }
      />
      <Route
        path="/sets/new"
        element={
          <ProtectedRoute>
            <CreateSet />
          </ProtectedRoute>
        }
      />
      <Route
        path="/sets/:setId"
        element={
          <ProtectedRoute>
            <SetDetail />
          </ProtectedRoute>
        }
      />
      <Route path="/" element={<Navigate to="/dashboard" replace />} />
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  </>;
}

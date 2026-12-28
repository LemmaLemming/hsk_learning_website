import { useEffect, useState } from "react";
import { enabled, removeStudyBanner, showStudyBanner } from "../services/ads";

export default function StudyAdFooter({ paused }: { paused: boolean }) {
  const [online, setOnline] = useState(navigator.onLine);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const visible = enabled && !paused && online;
  useEffect(() => {
    if (!visible) return;
    let active = true;
    setUnavailable(false);
    void showStudyBanner(() => active).then(
      shown => { if (active) setUnavailable(!shown); },
      () => { if (active) setUnavailable(true); }
    );
    return () => {
      active = false;
      void removeStudyBanner().catch(() => {});
    };
  }, [visible]);
  return visible && !unavailable ? <div className="ad-space" aria-hidden style={{ height: 66 }} /> : null;
}

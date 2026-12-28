import { useEffect, useState } from "react";
import { enabled, removeStudyBanner, showStudyBanner } from "../services/ads";

export default function StudyAdFooter({ paused }: { paused: boolean }) {
  const [online, setOnline] = useState(navigator.onLine);
  // A native banner floats above the WebView. On short screens, even the
  // reserved footer leaves too little space for the card and grade buttons.
  const [shortScreen] = useState(() => window.matchMedia("(max-height: 500px)"));
  const [compact, setCompact] = useState(shortScreen.matches);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const update = () => setCompact(shortScreen.matches);
    shortScreen.addEventListener("change", update);
    update();
    return () => shortScreen.removeEventListener("change", update);
  }, [shortScreen]);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  const visible = enabled && !paused && online && !compact;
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

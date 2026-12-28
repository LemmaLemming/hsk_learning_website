import { useLayoutEffect, useRef, useState } from "react";

export type SaveStatus = "idle" | "saving" | "saved" | "error";

type Write = () => Promise<void>;
type Report = (status: SaveStatus, error: string | null) => void;

/** Both Firestore and guest transactions enqueue in call order. Submit even
 * when an earlier write is awaiting connectivity, but never report its stale
 * acknowledgement or failure as the result of newer edits. */
export function createAutosave(report: Report) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Write | undefined;
  let current: Promise<void> | undefined;
  let revision = 0;
  const flush = () => {
    clearTimeout(timer);
    if (!pending) return current ?? Promise.resolve();
    const save = pending;
    const id = revision;
    pending = undefined;
    report("saving", null);
    current = (async () => {
      try {
        await save();
        if (revision === id) report("saved", null);
      } catch (error) {
        if (revision === id) {
          pending = save;
          report("error", (error as Error).message || "Could not save changes.");
        }
      }
    })();
    return current;
  };
  return {
    flush,
    schedule(save: Write, delay: number) {
      clearTimeout(timer);
      ++revision;
      pending = save;
      if (delay === 0) void flush();
      else {
        report("saving", null);
        timer = setTimeout(flush, delay);
      }
    },
  };
}

/** Only committed edits are dirty. Merely opening or leaving a set (including
 * Strict Mode remounts) must never write a stale snapshot back to storage. */
export function useAutosave<T>(save: Write, data: T, delay = 2000, enabled = true) {
  const [state, setState] = useState<{ status: SaveStatus; error: string | null }>({
    status: "idle", error: null,
  });
  const [queue] = useState(() => createAutosave((status, error) => setState({ status, error })));
  const previous = useRef({ enabled: false, data });
  useLayoutEffect(() => {
    if (enabled && previous.current.enabled && !Object.is(previous.current.data, data))
      queue.schedule(save, delay);
    previous.current = { enabled, data };
  }, [data, delay, enabled, queue, save]);

  useLayoutEffect(() => {
    const leave = () => { void queue.flush(); };
    const hide = () => { if (document.hidden) leave(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", leave);
    window.addEventListener("beforeunload", leave);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("beforeunload", leave);
      leave();
    };
  }, [queue]);

  return { ...state, flush: queue.flush };
}

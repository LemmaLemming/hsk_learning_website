import { useEffect, useState } from "react";
import { loadLevels } from "../services/vocabLoader";
import type { VocabEntry } from "../types";

interface State {
  key: string;
  data: Map<number, VocabEntry[]>;
  error: string | null;
}

export function useVocabData(levels: number[]) {
  const key = [...new Set(levels)].sort((a, b) => a - b).join(",");
  const [state, setState] = useState<State>({ key: "", data: new Map(), error: null });
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    const requested = key ? key.split(",").map(Number) : [];
    loadLevels(requested)
      .then((data) => {
        if (active) setState({ key, data, error: null });
      })
      .catch((e: unknown) => {
        if (active) setState({ key, data: new Map(), error: (e as Error).message });
      });
    return () => { active = false; };
  }, [key, attempt]);

  return {
    data: state.data,
    loading: state.key !== key,
    error: state.key === key ? state.error : null,
    retry: () => {
      setState({ ...state, key: "retry", error: null });
      retry((i) => i + 1);
    },
  };
}

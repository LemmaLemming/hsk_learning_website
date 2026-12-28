import { useMemo, useState } from "react";
import { useVocabData } from "../hooks/useVocabData";
import { LEVELS } from "../services/vocabLoader";
import { getCandidates, selectedItems, type Selection } from "../utils/vocabSelection";
import type { VocabItem } from "../types";
import WordPicker from "./WordPicker";

interface Props {
  existingKeys: Set<string>;
  onAdd: (items: VocabItem[]) => void;
  onClose: () => void;
  tutorialActive?: boolean;
  onSkipTutorial?: () => void;
}

export default function AddVocabModal({
  existingKeys, onAdd, onClose, tutorialActive, onSkipTutorial,
}: Props) {
  const [levels, setLevels] = useState<number[]>([]);
  const [selection, setSelection] = useState<Selection>(new Map());
  const { data, loading, error, retry } = useVocabData(levels);
  const candidates = useMemo(
    () => getCandidates(levels, data, existingKeys), [data, levels, existingKeys]
  );
  const items = useMemo(() => selectedItems(selection, candidates), [selection, candidates]);

  const toggle = (level: number) => {
    if (levels.includes(level)) {
      setLevels(levels.filter((l) => l !== level));
      const next = new Map(selection);
      next.delete(level);
      setSelection(next);
    } else setLevels([...levels, level]);
  };

  return (
    <div className="modal-overlay">
      <div className="modal wide" role="dialog" aria-modal="true" aria-labelledby="add-vocab-title" data-tour="add-vocab-modal">
        <div className="modal-head">
          <h3 id="add-vocab-title">Add vocabulary</h3>
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
        {tutorialActive && (
          <aside className="add-vocab-tutorial" aria-label="Add vocabulary tutorial">
            <p>Choose levels and tick words to add. Cancel continues the guide without adding words.</p>
            <button className="btn" onClick={onSkipTutorial}>Skip tour</button>
          </aside>
        )}
        <div className="level-grid">
          {LEVELS.map((level) => (
            <label key={level} className="level-chip">
              <input type="checkbox" checked={levels.includes(level)} onChange={() => toggle(level)} />
              <span>HSK {level}</span>
            </label>
          ))}
        </div>
        {error ? (
          <p className="error" role="alert">{error} <button className="btn" onClick={retry}>Retry</button></p>
        ) : loading ? (
          <p className="loading">Loading…</p>
        ) : levels.length ? (
          <WordPicker
            vocabulary={data} words={candidates} selection={selection} onChange={setSelection}
            placeholder="Search by character or pinyin…" empty="All words in these levels are already in the set."
          />
        ) : <p className="placeholder">Choose a level to see words you can add.</p>}
        <div className="modal-actions">
          <button
            className="btn primary"
            disabled={loading || !!error || !items.length}
            onClick={() => { onAdd(items); onClose(); }}
          >
            Add {items.length} item{items.length === 1 ? "" : "s"}
          </button>
        </div>
      </div>
    </div>
  );
}

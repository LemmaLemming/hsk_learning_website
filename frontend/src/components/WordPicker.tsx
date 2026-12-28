import { useMemo, useRef, useState } from "react";
import {
  filterWords, isChosen, selectWords,
  type EntryRef, type Selection, type Vocabulary,
} from "../utils/vocabSelection";

interface Props {
  vocabulary: Vocabulary;
  words: EntryRef[];
  selection: Selection;
  onChange: (selection: Selection) => void;
  review?: boolean;
  placeholder: string;
  empty?: string;
}

const PAGE_SIZE = 50;

/** Keep the DOM bounded even when reviewing all seven levels. Actions on
 * search results apply to every match, not just the 50 visible rows. */
export default function WordPicker({
  vocabulary, words, selection, onChange, review, placeholder, empty,
}: Props) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => filterWords(words, query), [words, query]);
  const last = Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1);
  const current = Math.min(page, last);
  const start = current * PAGE_SIZE;
  const visible = filtered.slice(start, start + PAGE_SIZE);

  const move = (n: number) => {
    setPage(n);
    if (scroll.current) scroll.current.scrollTop = 0;
  };
  const bulk = (include: boolean) => {
    onChange(selectWords(selection, vocabulary, filtered, include));
  };
  return (
    <>
      {review && (
        <div className="select-links">
          <button type="button" className="retro-btn" disabled={!filtered.length} onClick={() => bulk(true)}>
            {query.trim() ? "Select matches" : "Select All"}
          </button>
          <button type="button" className="retro-btn" disabled={!filtered.length} onClick={() => bulk(false)}>
            {query.trim() ? "Clear matches" : "Clear All"}
          </button>
        </div>
      )}
      <input
        id={review ? "vocab-search" : undefined}
        className="retro-input search-input"
        type="search"
        aria-label={placeholder}
        placeholder={placeholder}
        value={query}
        onChange={(e) => { setQuery(e.target.value); move(0); }}
      />
      {last > 0 && (
        <div className="pagination-controls">
          <button type="button" className="retro-btn" disabled={!current} onClick={() => move(current - 1)}>
            Previous
          </button>
          <span aria-live="polite">{start + 1}–{start + visible.length} / {filtered.length}</span>
          <button type="button" className="retro-btn" disabled={current === last} onClick={() => move(current + 1)}>
            More
          </button>
        </div>
      )}
      <div className={review ? "review-scroll" : "vocab-list"} ref={scroll}>
        {!visible.length && (
          <p className="placeholder">{!words.length && empty ? empty : "No matching words."}</p>
        )}
        {visible.map(({ level, entry }) => {
          const checked = isChosen(selection, level, entry.id);
          return (
            <label key={`${level}:${entry.id}`} className="vocab-row">
              <input
                type="checkbox"
                checked={checked}
                onChange={() => onChange(selectWords(selection, vocabulary, [{ level, entry }], !checked))}
              />
              <span className="vocab-level">HSK {level}</span>
              <span className="vocab-char">{entry.s}</span>
              <span className="vocab-pinyin">{entry.f?.[0]?.i?.y ?? ""}</span>
              <span className="vocab-meaning">{entry.f?.[0]?.m?.[0] ?? ""}</span>
            </label>
          );
        })}
      </div>
    </>
  );
}

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import TutorialPopover from "../components/TutorialPopover";
import WordPicker from "../components/WordPicker";
import { useVocabData } from "../hooks/useVocabData";
import { useAndroidBack } from "../hooks/useAndroidBack";
import { LEVELS, LEVEL_WORD_COUNTS } from "../services/vocabLoader";
import { createSet } from "../services/setService";
import { getOrCreateUserDoc, updateUserPreferences } from "../services/userService";
import { getCandidates, selectedItems, toggleLevel, type Selection } from "../utils/vocabSelection";

const STEPS = ["Name Your Set", "Select HSK Levels", "Review & Select", "Create"];
const TOUR = [
  ["set-name-input", "Type a name for your set."],
  ["name-next", "Tap Next to choose vocabulary levels."],
  ["level-4-check", "Tick a level to include all its words. Try HSK 4 or choose another level."],
  ["level-5-browse", "Tap Browse to choose individual words from a level."],
  ["individual-words", "Search by character or pinyin. Tick the words you want, then choose Review selection."],
  ["levels-next", "Tap Next to review the words in your set."],
  ["review-next", "Review the selected words and tap Next to confirm your set."],
  ["create-set-btn", "Tap Create Set to start studying."],
];

export default function CreateSet() {
  const { user, isGuest } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [selection, setSelection] = useState<Selection>(new Map());
  const [expanded, setExpanded] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guide, setGuide] = useState(false);
  const [nameEntered, setNameEntered] = useState(false);
  const [browsed, setBrowsed] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const mounted = useRef(false);

  const levels = useMemo(() => [...selection.keys()], [selection]);
  const { data, loading, error: loadError, retry } = useVocabData(
    expanded && step === 1 ? [...levels, expanded] : levels
  );
  const candidates = useMemo(() => getCandidates(levels, data), [levels, data]);
  const expandedWords = useMemo(() => expanded ? getCandidates([expanded], data) : [], [expanded, data]);
  const items = useMemo(() => selectedItems(selection, candidates), [selection, candidates]);
  const levelCount = useMemo(() => new Set(items.map((item) => item.level)).size, [items]);
  const canNext = step === 0 ? !!name.trim() : !!items.length && !loading && !loadError;

  useLayoutEffect(() => { window.scrollTo(0, 0); }, [step]);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    if (user) {
      getOrCreateUserDoc(user)
        .then((prefs) => { if (active) setGuide(!prefs.hasSeenCreateSetTutorial); })
        .catch(() => { /* The guide is optional. */ });
    }
    return () => { mounted.current = false; active = false; };
  }, [user]);

  const skipTour = () => {
    setGuide(false);
    if (user) void updateUserPreferences(user.uid, { hasSeenCreateSetTutorial: true })
      .catch(() => setError("The guide is hidden for now. Could not save that preference."));
  };

  const browse = (level: number) => {
    if (expanded === level) {
      setExpanded(null);
      setBrowsed(true);
    } else setExpanded(level);
  };

  useAndroidBack(() => {
    if (creating) return true;
    if (guide) skipTour();
    else if (expanded) browse(expanded);
    else if (step > 0) {
      setError(null);
      setStep(step - 1);
    } else {
      return !!(name.trim() || selection.size) && !window.confirm("Discard this unfinished set?");
    }
    return true;
  });

  const handleCreate = async () => {
    if (!user || creating || !canNext) return;
    setCreating(true);
    setError(null);
    try {
      const id = await createSet(user.uid, name, items);
      if (mounted.current) navigate(`/sets/${id}`, { replace: true });
    } catch (e) {
      setError((e as Error).message);
      setCreating(false);
    }
  };

  // Derive the coach mark from the visible step so going Back or choosing a
  // different level cannot leave an invisible target blocking the guide.
  const tourStep = step === 0 ? (nameEntered && name.trim() ? 3 : 2)
    : step === 1 ? (expanded ? 6 : !items.length ? 4 : browsed ? 7 : 5)
    : step === 2 ? 8 : 9;
  const [target, hint] = TOUR[tourStep - 2];
  const reviewGuide = tourStep === 8 && !reviewed;
  const count = `${items.length} word${items.length === 1 ? "" : "s"} from ${levelCount} level${levelCount === 1 ? "" : "s"}`;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1>Create a New Set</h1>
          <span className="step-indicator">Step {step + 1} of 4: {STEPS[step]}</span>
        </div>
        <button className="retro-btn" disabled={creating} onClick={() => navigate("/dashboard")}>
          [ &lt;&lt; Back to Dashboard ]
        </button>
      </header>

      {error && <p role="alert" className="error">{error}</p>}
      {loadError && (
        <p role="alert" className="error">{loadError} <button className="retro-btn" onClick={retry}>Retry</button></p>
      )}

      {step === 0 && (
        <fieldset>
          <legend>Set Name</legend>
          <label htmlFor="set-name">Give your set a name</label>
          <br />
          <input
            id="set-name" className="retro-input" type="text" maxLength={100}
            placeholder="e.g. HSK 1+2 mix" value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => { if (name.trim()) setNameEntered(true); }}
            data-tour="set-name-input"
          />
        </fieldset>
      )}

      {step === 1 && (
        <fieldset>
          <legend>Select HSK Levels</legend>
          <p>Tick a level to include all its words, or browse it to choose individual words.</p>
          <table className="retro-table level-table">
            <thead><tr><th>Incl.</th><th>Level</th><th>Words</th><th>Browse</th></tr></thead>
            <tbody>
              {LEVELS.map((level) => {
                const choice = selection.get(level);
                const total = LEVEL_WORD_COUNTS[level];
                const size = choice === "all" ? total : choice?.size ?? 0;
                const open = expanded === level;
                return (
                  <Fragment key={level}>
                    <tr className={open ? "selected-row" : ""}>
                      <td>
                        <label className="level-include">
                          <input
                            aria-label={`Include HSK ${level}`} type="checkbox"
                            checked={size === total}
                            ref={(input) => { if (input) input.indeterminate = size > 0 && size < total; }}
                            onChange={() => setSelection((prev) => toggleLevel(prev, level, total))}
                            data-tour={`level-${level}-check`}
                          />
                        </label>
                      </td>
                      <td className="level-name-cell">
                        <a href="#" aria-expanded={open} onClick={(e) => { e.preventDefault(); browse(level); }}>
                          HSK {level}
                        </a>
                      </td>
                      <td>{size && size < total ? `${size} / ${total}` : `${total} words`}</td>
                      <td className="level-expand-link">
                        <a
                          href="#" aria-expanded={open} aria-label={`${open ? "Close" : "Browse"} HSK ${level}`}
                          onClick={(e) => { e.preventDefault(); browse(level); }}
                          data-tour={`level-${level}-browse`}
                        >
                          {open ? "[close]" : "[browse ↕]"}
                        </a>
                      </td>
                    </tr>
                    {open && (
                      <tr className="no-hover">
                        <td colSpan={4} className="level-expanded" data-tour="individual-words">
                          {loading ? <p className="loading">Loading HSK {level}…</p> : !loadError && (
                            <WordPicker
                              vocabulary={data} words={expandedWords} selection={selection} onChange={setSelection}
                              placeholder={`Search HSK ${level} by character or pinyin…`}
                            />
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <p className="selection-count" aria-live="polite">{loading ? "Loading vocabulary…" : count}</p>
        </fieldset>
      )}

      {step === 2 && (
        <fieldset data-tour="review-words">
          <legend>Review &amp; Select</legend>
          <p className="selection-count" aria-live="polite">Selected {count}</p>
          {loading ? <p className="loading">Loading vocabulary…</p> : !loadError && (
            <WordPicker
              review vocabulary={data} words={candidates} selection={selection} onChange={setSelection}
              placeholder="Search by character or pinyin…"
            />
          )}
        </fieldset>
      )}

      {step === 3 && (
        <fieldset>
          <legend>Ready to Create</legend>
          <p>Set name: <b>{name.trim()}</b></p>
          <p>{count}</p>
          <p className="placeholder">
            {isGuest ? "This set will be saved on this device." : "This set will be saved to your account."}
          </p>
        </fieldset>
      )}

      <div className="step-actions">
        {step > 0 && (
          <button className="retro-btn" disabled={creating} onClick={() => { setError(null); setStep(step - 1); }}>
            &lt;&lt; Back
          </button>
        )}
        {step < STEPS.length - 1 ? (
          <button
            className="retro-btn primary" disabled={!canNext}
            onClick={() => { if (step === 1) setExpanded(null); setStep(step + 1); }}
            data-tour={["name-next", "levels-next", "review-next"][step]}
          >
            Next &gt;&gt;
          </button>
        ) : (
          <button
            className="retro-btn primary" disabled={creating || !canNext}
            onClick={handleCreate} data-tour="create-set-btn"
          >
            {creating ? "Creating..." : "[ Create Set ]"}
          </button>
        )}
      </div>

      {guide && (
        <TutorialPopover
          targetSelector={`[data-tour='${reviewGuide ? "review-words" : target}']`}
          body={reviewGuide ? "Search and untick any words you don't want, then choose Finished reviewing." : hint}
          browse={tourStep === 6 || reviewGuide}
          placement={tourStep === 9 ? "top" : "bottom"}
          stepNumber={tourStep} totalSteps={16} onSkip={skipTour}
          primaryLabel={
            tourStep === 2 ? "Name entered" : tourStep === 6 ? "Review selection"
            : reviewGuide ? "Finished reviewing" : undefined
          }
          onPrimary={() => {
            if (tourStep === 2 && name.trim()) setNameEntered(true);
            if (tourStep === 6) { setBrowsed(true); setExpanded(null); }
            if (reviewGuide) setReviewed(true);
          }}
        />
      )}
    </div>
  );
}

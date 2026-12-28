import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { DragDropContext, Droppable, Draggable, type DropResult } from "@hello-pangea/dnd";
import { useAuth } from "../contexts/AuthContext";
import { getSet, updateSet, touchSet, saveLastPage } from "../services/setService";
import { saveStudyProgress, type Progress } from "../services/studyProgress";
import { uniqueItems } from "../services/setData";
import { getOrCreateUserDoc, updateUserPreferences } from "../services/userService";
import { getVocabById } from "../services/vocabLoader";
import { useVocabData } from "../hooks/useVocabData";
import { useAutosave } from "../hooks/useAutosave";
import { useAndroidBack } from "../hooks/useAndroidBack";
import VocabCard from "../components/VocabCard";
import FlashcardDeck from "../components/FlashcardDeck";
import TutorialPopover from "../components/TutorialPopover";
import AddVocabModal from "../components/AddVocabModal";
import StudyAdFooter from "../components/StudyAdFooter";
import {
  DEFAULT_FLASHCARD_FRONT_FIELDS,
  DEFAULT_FLASHCARD_BACK_FIELDS,
  type HydratedVocabItem,
  type UserPreferences,
  type VocabItem,
  type VocabSetDoc,
  type VocabStatus,
} from "../types";
import {
  clampPage, gradeWord, keyOf, labelWord, movePage, parseDeckSize,
  reorderPage, repeatPage, startStudy, type StatusFilter, type StudyRound,
} from "../utils/study";

const FILTERS: [StatusFilter, string][] = [
  ["all", "ALL"], ["unlearned", "Unlearned"], ["learnt", "Learnt"], ["skipped", "Skipped"],
];

const STUDY_TOUR = [
  ["shuffle-btn", "Shuffle to randomize your set.", "Keep current order"],
  ["add-vocab-btn", "Tap Add vocab to add words.", "Continue without adding"],
  ["deck-size-controls", "Enter a daily deck size, then tap Go to open your flashcards."],
];

type SetData = Pick<VocabSetDoc, "name" | "items" | "shuffled" | "subsetSize">;

export default function SetDetail() {
  const { setId } = useParams();
  const { user } = useAuth();
  if (!user || !setId) return null;
  // A route or account switch must flush the old set to its own document.
  return <SetView key={`${user.uid}:${setId}`} uid={user.uid} setId={setId} />;
}

function SetView({ uid, setId }: { uid: string; setId: string }) {
  const { user } = useAuth();
  const [data, setData] = useState<SetData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [showAdd, setShowAdd] = useState(false);
  const [subsetInput, setSubsetInput] = useState("");
  const [sizeError, setSizeError] = useState(false);
  const [listMode, setListMode] = useState(false);
  const [listPage, setListPage] = useState(0);
  const [dailyPage, setDailyPage] = useState(0);
  const savedPage = useRef(0);
  const baseline = useRef<Progress | null>(null);
  const [session, setSession] = useState<StudyRound | null>(null);
  const [roundId, setRoundId] = useState(0);
  const [tourStep, setTourStep] = useState<number | null>(null);
  const [labelsActive, setLabelsActive] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const { items = [], subsetSize = null } = data ?? {};
  const studyMode = !!subsetSize && !listMode;
  const pageSize = prefs?.pageSize ?? 50;

  useEffect(() => {
    let active = true;
    getSet(uid, setId).then((set) => {
      if (!active) return;
      const size = set.subsetSize && Number.isSafeInteger(set.subsetSize) && set.subsetSize > 0
        ? set.subsetSize : null;
      baseline.current = { items: set.items, shuffled: !!set.shuffled, subsetSize: size };
      setData({ name: set.name, ...baseline.current });
      setSubsetInput(size ? String(size) : "");
      setOptionsOpen(!size);
      savedPage.current = size ? set.lastDeckPage ?? 0 : 0;
      setDailyPage(savedPage.current);
      void touchSet(uid, setId).catch(() => {});
    }).catch((e) => {
      if (active) setError((e as Error).message);
    });
    return () => { active = false; };
  }, [uid, setId, attempt]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    getOrCreateUserDoc(user)
      .then((p) => { if (active) setPrefs(p); })
      .catch(() => { /* Default fields are available offline. */ })
      .finally(() => { if (active) setPreferencesReady(true); });
    return () => { active = false; };
  }, [user]);

  const autosave = useAutosave(async () => {
    if (!data || !baseline.current) return;
    const next = { items: data.items, shuffled: data.shuffled, subsetSize: data.subsetSize };
    if (uid === "guest") {
      await updateSet(uid, setId, data.subsetSize ? next : { ...next, lastDeckPage: null });
      return;
    }
    const before = baseline.current;
    baseline.current = next;
    let stored = false;
    try {
      await saveStudyProgress(uid, setId, before, next, () => { stored = true; }, 500);
    } catch (error) {
      // A failed cloud write is still in the local journal. Reverting the
      // baseline in that case would make the next undo look like a no-op.
      if (!stored && baseline.current === next) baseline.current = before;
      throw error;
    }
  }, data, 0, !!data);

  const levels = useMemo(() => [...new Set(items.map((item) => item.level))], [items]);
  const vocab = useVocabData(levels);
  const hydrated = useMemo(() => {
    const result = new Map<string, HydratedVocabItem>();
    if (vocab.loading || vocab.error) return result;
    for (const item of items) {
      const entry = getVocabById(item.level, item.vocabId);
      if (entry) result.set(keyOf(item), { item, entry });
    }
    return result;
  }, [items, vocab.data, vocab.loading, vocab.error]);

  const available = useMemo(() => Array.from(hydrated.values(), (h) => h.item), [hydrated]);
  const ready = !!data && preferencesReady && !vocab.loading && !vocab.error;
  const counts = useMemo(() => {
    const totals = { all: items.length, unlearned: 0, learnt: 0, skipped: 0 };
    for (const item of items) totals[item.status]++;
    return totals;
  }, [items]);

  // Only the unfiltered daily position is persistent. Review and list page
  // numbers are in different coordinate systems and must not overwrite it.
  const activeCount = useMemo(() => available.filter((i) => i.status !== "skipped").length, [available]);
  const resume = subsetSize ? clampPage(dailyPage, Math.ceil(activeCount / subsetSize)) : 0;
  useEffect(() => {
    if (!ready || !subsetSize || hydrated.size !== items.length) return;
    if (dailyPage !== resume) setDailyPage(resume);
    if (savedPage.current === resume) return;
    savedPage.current = resume;
    void saveLastPage(uid, setId, resume).catch(() => {
      if (savedPage.current === resume) savedPage.current = -1;
    });
  }, [ready, dailyPage, resume, subsetSize, uid, setId, hydrated.size, items.length]);

  const round = useMemo(() => {
    if (!studyMode || !subsetSize || !ready) return null;
    return session ?? startStudy(available, subsetSize, filter, filter === "all" ? resume : 0);
  }, [studyMode, subsetSize, ready, session, available, filter, resume]);

  const filtered = useMemo(() => filter === "all"
    ? available
    : available.filter((item) => item.status === filter),
  [available, filter]);
  const totalPages = round ? round.pages.length : Math.ceil(filtered.length / pageSize);
  const page = round ? round.page : clampPage(listPage, totalPages);
  const keys = round ? round.queue : filtered.slice(page * pageSize, (page + 1) * pageSize).map(keyOf);
  const visible = keys.map((key) => hydrated.get(key)!);
  const complete = !!round && !!round.pages.length && !round.queue.length;
  const roundLabel = filter === "all" ? "Day" : filter === "unlearned" ? "Practice" : "Review";
  const hasNext = page + 1 < totalPages;

  useEffect(() => {
    if (ready && !studyMode && page !== listPage) setListPage(page);
  }, [ready, studyMode, page, listPage]);

  useEffect(() => {
    if (ready && available.length && prefs?.hasSeenCreateSetTutorial === false &&
        tourStep === null && !labelsActive && !showAdd) {
      setOptionsOpen(true);
      setTourStep(10);
    }
  }, [ready, available.length, prefs?.hasSeenCreateSetTutorial, tourStep, labelsActive, showAdd]);

  const finishTutorial = async () => {
    const stored = updateUserPreferences(uid, { hasSeenCreateSetTutorial: true }).catch(() => {});
    // Await the local transaction before dismissing, so an immediate reload
    // can't restart the tour. A cloud acknowledgement can wait for reconnect.
    if (uid === "guest") await stored;
    setTourStep(null);
    setLabelsActive(false);
    setPrefs((previous) => previous ? { ...previous, hasSeenCreateSetTutorial: true } : previous);
  };

  const editItems = (next: VocabItem[], shuffled = data?.shuffled ?? false) => {
    if (!data || items === next) return;
    setData({ ...data, items: next, shuffled });
  };

  // The same page number may refer to different cards after a shuffle, an
  // addition or a filter change. Drop both the browser cursor and the face.
  const openRound = (newRound: StudyRound | null = null) => {
    setSession(newRound);
    setRoundId((id) => id + 1);
  };

  const selectFilter = (next: StatusFilter) => {
    if (next === filter) return;
    setFilter(next);
    setListPage(0);
    openRound();
    if (labelsActive) finishTutorial();
  };

  const switchMode = (showList: boolean) => {
    openRound();
    setListPage(0);
    setListMode(showList);
    setOptionsOpen(showList);
    if (labelsActive) finishTutorial();
  };

  const shuffle = () => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    editItems(copy, true);
    openRound();
    setListPage(0);
    setDailyPage(0);
    if (tourStep === 10) setTourStep(11);
  };

  const applySubset = () => {
    if (!data) return;
    const size = parseDeckSize(subsetInput);
    setSizeError(!size);
    if (!size) return;
    if (size !== subsetSize) {
      setData({ ...data, subsetSize: size });
      setDailyPage(0);
    }
    setSubsetInput(String(size));
    setFilter("all");
    switchMode(false);
    if (tourStep === 12) {
      setTourStep(null);
      if (activeCount) setLabelsActive(true);
      else finishTutorial();
    }
  };

  const removeSplit = () => {
    if (!data || !subsetSize) return;
    setData({ ...data, subsetSize: null });
    setDailyPage(0);
    setSubsetInput("");
    setSizeError(false);
  };

  const addItems = (newItems: VocabItem[]) => {
    const merged = uniqueItems([...items, ...newItems]);
    if (merged.length === items.length) return;
    editItems(merged, false);
    openRound();
    setFilter("all");
  };

  const handleDragEnd = ({ source, destination, draggableId }: DropResult) => {
    if (!destination || source.droppableId !== destination.droppableId ||
        keys[source.index] !== draggableId) return;
    editItems(reorderPage(items, keys, source.index, destination.index), false);
  };

  const changePage = (direction: -1 | 1) => {
    if (!round) {
      setListPage(clampPage(page + direction, totalPages));
      return;
    }
    const next = movePage(items, round, direction);
    openRound(next);
    if (filter === "all") setDailyPage(next.page);
  };

  const grade = (key: string, status: VocabStatus) => {
    if (!round) return;
    const result = gradeWord(items, round, key, status);
    editItems(result.items);
    setSession(result.round);
    if (!result.round.queue.length && labelsActive) finishTutorial();
  };

  const closeAdd = () => {
    setShowAdd(false);
    if (tourStep === 11) setTourStep(12);
  };

  useAndroidBack(() => {
    if (showAdd) closeAdd();
    else if (complete) {
      selectFilter("all");
      switchMode(true);
    } else if (tourStep !== null || labelsActive) void finishTutorial();
    else if (studyMode && optionsOpen) setOptionsOpen(false);
    else return false;
    return true;
  });

  const saveText = {
    saving: "Saving...", saved: !navigator.onLine && uid !== "guest" ? "Saved on device." : "Saved.",
    error: "Could not save.", idle: "",
  }[autosave.status];

  return (
    <div className="page set-detail">
      <div inert={complete || showAdd}>
        <header className="page-header">
          <div>
            <Link className="back-link" to="/dashboard">&lt;&lt; Back to Dashboard</Link>
            <h1>{data?.name}</h1>
            <span className={`save-indicator ${autosave.status}`} role="status">
              {saveText}
            </span>
            {autosave.error && (
              <span className="error-pre">
                {autosave.error} <button className="retro-btn" onClick={autosave.flush}>Retry save</button>
              </span>
            )}
          </div>
        </header>

        {error && <p className="error" role="alert">{error}{" "}
          <button className="retro-btn" onClick={() => { setError(null); setAttempt(attempt + 1); }}>Retry</button>
        </p>}
        {vocab.error && <p className="error" role="alert">{vocab.error}{" "}
          <button className="retro-btn" onClick={vocab.retry}>Retry</button>
        </p>}
        {!ready && !error && !vocab.error && <p className="loading">Loading vocabulary...</p>}
        {ready && (
          <>
            <details className="study-options" open={optionsOpen}
              onToggle={(e) => setOptionsOpen(e.currentTarget.open)}>
              <summary>Deck options</summary>
              <div className="study-controls">
                <button className="retro-btn" onClick={shuffle} disabled={items.length < 2} data-tour="shuffle-btn">
                  [ Shuffle ]
                </button>
                <form className="subset-control" data-tour="deck-size-controls" noValidate
                  onSubmit={(e) => { e.preventDefault(); applySubset(); }}>
                  <label htmlFor="subset-size">Split into daily decks of</label>
                  <input id="subset-size" type="number" inputMode="numeric" min={1} max={100}
                    placeholder="10" value={subsetInput} aria-invalid={sizeError}
                    onChange={(e) => { setSubsetInput(e.target.value); setSizeError(false); }}
                    data-tour="subset-size-input" />
                  <button type="submit" className="retro-btn" data-tour="deck-size-go" disabled={!available.length}>
                    [ Go ]
                  </button>
                </form>
                <button className="retro-btn primary" onClick={() => setShowAdd(true)} data-tour="add-vocab-btn">
                  [ + Add vocab ]
                </button>
                {subsetSize && (
                  <button className="retro-btn" onClick={() => switchMode(studyMode)}>
                    {studyMode ? "[ List view ]" : "[ Flashcards ]"}
                  </button>
                )}
                {subsetSize && listMode && (
                  <button className="retro-btn" onClick={removeSplit}>[ Remove split ]</button>
                )}
              </div>
              {sizeError && <p role="alert" className="error">Enter a whole number from 1 to 100.</p>}
            </details>

            <div className="filter-bar" role="group" aria-label="Filter vocabulary by learning status">
              <span>Show: </span>
              {FILTERS.map(([status, label]) => (
                <button key={status} type="button" aria-pressed={filter === status}
                  className={`filter-link${filter === status ? " active" : ""}`}
                  onClick={() => selectFilter(status)}>
                  {status === "all" && studyMode && counts.skipped
                    ? `(ALL active ${activeCount})`
                    : `(${label} ${counts[status]})`}
                </button>
              ))}
            </div>

            {items.length !== available.length && (
              <p className="error" role="alert">
                {items.length - available.length} unavailable vocabulary entries remain saved in this set.
              </p>
            )}
            {!visible.length && !complete && (
              <p className="placeholder">
                {!items.length ? "Use Add vocab to add words to this set."
                  : studyMode && filter === "all" && counts.skipped
                    ? "No active words. Choose Skipped to review or restore words."
                    : "No matching words."}
              </p>
            )}
            {totalPages > 1 && (
              <div className="pagination-controls">
                <button className="retro-btn" disabled={page === 0} onClick={() => changePage(-1)}>
                  {round && filter === "all" ? "‹ Prev day" : "‹ Prev page"}
                </button>
                <span className="page-indicator">Page {page + 1} of {totalPages}</span>
                <button className="retro-btn" disabled={!hasNext} onClick={() => changePage(1)}>
                  {round && filter === "all" ? "Next day ›" : "Next page ›"}
                </button>
              </div>
            )}

            {!!visible.length && (round ? (
              <FlashcardDeck
                key={roundId}
                deck={visible}
                deckIndex={page + 1}
                roundLabel={roundLabel}
                characterType={prefs?.characterType ?? "simplified"}
                frontFields={prefs?.flashcardFrontFields ?? DEFAULT_FLASHCARD_FRONT_FIELDS}
                backFields={prefs?.flashcardBackFields ?? DEFAULT_FLASHCARD_BACK_FIELDS}
                onGrade={grade}
                tutorialLabels={labelsActive}
                onTutorialCompleted={finishTutorial}
              />
            ) : (
              <DragDropContext onDragEnd={handleDragEnd}>
                <div className="daily-decks">
                  <fieldset className="daily-deck">
                    <legend className="deck-legend">
                      Showing {visible.length} of {filtered.length} word{filtered.length === 1 ? "" : "s"}
                    </legend>
                    <Droppable droppableId={`deck-${page}`}>
                      {(provided) => (
                        <div className="vocab-card-list" ref={provided.innerRef} {...provided.droppableProps}>
                          {visible.map((h, index) => (
                            <Draggable key={keyOf(h.item)} draggableId={keyOf(h.item)} index={index}>
                              {(dragProvided, snapshot) => (
                                <div ref={dragProvided.innerRef} {...dragProvided.draggableProps}
                                  className={snapshot.isDragging ? "dragging" : ""}>
                                  <div className="vocab-card-row">
                                    <span className="drag-handle" {...dragProvided.dragHandleProps} title="Drag to reorder">⠿</span>
                                    <VocabCard hydrated={h}
                                      characterType={prefs?.characterType ?? "simplified"}
                                      visibleFields={prefs?.visibleFields ?? ["pinyin", "meaning"]}
                                      onCycleStatus={(level, vocabId, status) =>
                                        editItems(labelWord(items, keyOf({ level, vocabId }), status))}
                                      onRemove={(level, vocabId) =>
                                        editItems(items.filter((item) => item.level !== level || item.vocabId !== vocabId))}
                                    />
                                  </div>
                                </div>
                              )}
                            </Draggable>
                          ))}
                          {provided.placeholder}
                        </div>
                      )}
                    </Droppable>
                  </fieldset>
                </div>
              </DragDropContext>
            ))}
          </>
        )}
      </div>

      {complete && round && (
        <div className="congrats-overlay" role="dialog" aria-modal="true" aria-labelledby="round-result">
          <div className="congrats-box">
            <span className="congrats-stars" aria-hidden="true">★★★</span>
            <h2 id="round-result">{filter === "all" ? `Day ${page + 1} complete!` : `${roundLabel} complete`}</h2>
            <p>
              {roundLabel === "Review" ? "You finished this review." : "You finished this deck. 加油！"}
              {filter === "unlearned" && !!round.pages[page].length &&
                " Redo moves these words back to Unlearned."}
            </p>
            <div className="congrats-actions">
              {!!round.pages[page].length && (
                <button className="retro-btn" onClick={() => {
                  const result = repeatPage(items, round);
                  editItems(result.items);
                  setSession(result.round);
                }}>
                  [ Redo ↺ ]
                </button>
              )}
              <button className="retro-btn primary" autoFocus onClick={() => {
                if (hasNext) changePage(1);
                else { selectFilter("all"); switchMode(true); }
              }}>
                {hasNext ? "[ Continue ]" : "[ Back to set ]"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showAdd && (
        <AddVocabModal
          existingKeys={new Set(items.map(keyOf))}
          onAdd={addItems}
          onClose={closeAdd}
          tutorialActive={tourStep === 11}
          onSkipTutorial={finishTutorial}
        />
      )}

      {!!round && !!round.pages.length && (
        <StudyAdFooter paused={showAdd || tourStep !== null || labelsActive || complete} />
      )}

      {tourStep !== null && ready && !showAdd && !complete && (
        <TutorialPopover
          targetSelector={`[data-tour='${STUDY_TOUR[tourStep - 10][0]}']`}
          body={STUDY_TOUR[tourStep - 10][1]}
          placement="bottom"
          stepNumber={tourStep}
          totalSteps={16}
          primaryLabel={STUDY_TOUR[tourStep - 10][2]}
          onPrimary={tourStep < 12 ? () => setTourStep(tourStep + 1) : undefined}
          onSkip={finishTutorial}
        />
      )}
    </div>
  );
}

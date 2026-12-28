import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { useAndroidBack } from "../hooks/useAndroidBack";
import {
  getUserSets,
  type ListedSet,
  deleteSet,
  type SetWithId,
} from "../services/setService";
import {
  getOrCreateUserDoc,
  updateUserPreferences,
} from "../services/userService";
import { dateMillis } from "../services/setData";
import { daysLearntInfo } from "../utils/study";
import { LegalLinks } from "../components/Information";
import GlobalSettings from "../components/GlobalSettings";
import TutorialPopover from "../components/TutorialPopover";
import type {
  CharacterType,
  PageSize,
  UserPreferences,
  VisibleField,
  FlashcardField,
} from "../types";

const ASCII_HEADER = `╔══════════════════════════════════╗
║   HSK VOCAB TRAINER DASHBOARD   ║
╚══════════════════════════════════╝`;

function formatDate(value: unknown): string {
  if (!value) return "never";
  if (typeof value === "object" && "toDate" in (value as object)) {
    return (value as { toDate: () => Date }).toDate().toLocaleDateString();
  }
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString();
}

function statusCounts(set: SetWithId) {
  const counts = { unlearned: 0, learnt: 0, skipped: 0 };
  for (const item of set.items ?? []) {
    counts[item.status] = (counts[item.status] ?? 0) + 1;
  }
  return counts;
}

const SETTINGS_GUIDE = [
  ["open-settings", "Tap Settings to choose how your words appear."],
  ["character-type", "Choose simplified or traditional characters."],
  ["visible-fields", "Choose which details appear in your vocabulary lists."],
  ["page-size", "Choose how many words to list per page. Set daily deck sizes separately in each set."],
  ["flashcard-front", "Choose what you want to see before flipping each card."],
  ["flashcard-back", "Choose what the answer side shows when you flip."],
  ["settings-save", "Save your choices to continue the guide."],
  ["close-settings", "Close Settings, open a set and flip a card to try your new display."],
];

export default function SetList() {
  const { user } = useAuth();
  // Clear all previous account state before rendering a different user's sets.
  return user ? <Dashboard key={user.uid} /> : null;
}

function Dashboard() {
  const { user, signOut, isGuest } = useAuth();
  const navigate = useNavigate();
  const [sets, setSets] = useState<ListedSet[] | null>(null);
  const [prefs, setPrefs] = useState<UserPreferences | null>(null);
  const [prefsError, setPrefsError] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [guide, setGuide] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const deleted = useRef(new Set<string>());
  const help = useRef<HTMLDetailsElement>(null);
  // The service returns newest first. Keep that order for unopened sets and ties.
  const panels = useMemo(() => sets?.map((set) => ({
    set,
    counts: statusCounts(set),
    days: daysLearntInfo(set.items, set.subsetSize),
    accessed: dateMillis(set.lastAccessedAt),
  })).sort((a, b) => b.accessed - a.accessed), [sets]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    setError(null);
    setPrefsError(false);
    getOrCreateUserDoc(user)
      .then((p) => { if (active) setPrefs(p); })
      .catch(() => { if (active) setPrefsError(true); });

    const apply = (list: ListedSet[]) => {
      if (active) setSets(list.filter((s) => !deleted.current.has(s.id)));
    };
    getUserSets(user.uid, apply).then(apply).catch((e) => {
      if (active) {
        setSets(null);
        setError((e as Error).message);
      }
    });
    return () => { active = false; };
  }, [user, retry]);

  useAndroidBack(() => {
    if (showSettings || guide !== null) {
      setGuide(null);
      setShowSettings(false);
    } else if (help.current?.open) {
      help.current.open = false;
    } else if (prefs?.onboardingComplete && !prefs.hasSeenCreateSetTutorial) {
      void setTutorial(true);
    } else return false;
    return true;
  });

  // Phase 2 guard: first-time users must complete onboarding first.
  if (prefs && prefs.onboardingComplete === false) {
    return <Navigate to="/onboarding" replace />;
  }

  const handleSaveSettings = async (p: {
    characterType: CharacterType;
    visibleFields: VisibleField[];
    flashcardFrontFields: FlashcardField[];
    flashcardBackFields: FlashcardField[];
    pageSize: PageSize;
  }) => {
    if (!user) return;
    await updateUserPreferences(user.uid, p);
    setPrefs((prev) => (prev ? { ...prev, ...p } : prev));
  };

  const setTutorial = async (seen: boolean) => {
    if (!user) return;
    if (help.current) help.current.open = false;
    setGuide(null);
    setPrefs((prev) => prev && { ...prev, hasSeenCreateSetTutorial: seen });
    try {
      await updateUserPreferences(user.uid, { hasSeenCreateSetTutorial: seen });
    } catch {
      setError("Could not save your tutorial preference. Please retry.");
    }
  };

  const closeSettings = () => {
    setShowSettings(false);
    setGuide(null);
  };

  const confirmDelete = async (set: SetWithId) => {
    if (!user || deleting) return;
    if (!window.confirm(`Delete set "${set.name}"?\n\nThis action cannot be undone.`)) return;
    setDeleting(set.id);
    try {
      await deleteSet(user.uid, set.id);
      deleted.current.add(set.id);
      setSets((prev) => prev?.filter((s) => s.id !== set.id) ?? prev);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDeleting(null);
    }
  };

  const allCounts = panels?.reduce((sum, { counts }) => ({
    learnt: sum.learnt + counts.learnt,
    skipped: sum.skipped + counts.skipped,
  }), { learnt: 0, skipped: 0 });

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <pre className="ascii-header">{ASCII_HEADER}</pre>
          <div className="user-info">
            What's up, <b>{prefs?.displayName ?? user?.displayName ?? ""}</b>
            {allCounts && (
              <span>
                | {allCounts.learnt} learnt · {allCounts.skipped} skipped
                across {panels?.length} set{panels?.length === 1 ? "" : "s"}
              </span>
            )}
          </div>
        </div>
        <div className="user-info dashboard-actions">
          {isGuest && <Link className="retro-btn" to="/login?link=1">Sign in &amp; sync</Link>}
          <button
            className="retro-btn" data-tour="open-settings" disabled={!prefs}
            onClick={() => {
              if (help.current) help.current.open = false;
              setShowSettings(true);
              if (guide === 0) setGuide(1);
            }}
          >
            [ ⚙ Settings ]
          </button>
          <details ref={help} className="dashboard-help">
            <summary>Help &amp; account</summary>
            <div>
              <button className="retro-btn" disabled={!prefs} onClick={() => void setTutorial(false)}>
                Create &amp; study guide
              </button>
              <button className="retro-btn" disabled={!prefs} onClick={() => {
                if (help.current) help.current.open = false;
                setGuide(0);
              }}>
                Settings &amp; display guide
              </button>
              <button className="retro-btn" onClick={() => void signOut().catch((e) => setError(e.message))}>
                {isGuest ? "[ Exit guest study ]" : "[ Sign out ]"}
              </button>
            </div>
          </details>
        </div>
      </header>

      <div className="marquee">
        <span>
          {" "}
          &gt;&gt;&gt; Welcome to HSK Learner! Create a set, then tap its name to study. 加油！{" "}
        </span>
      </div>

      {(error || prefsError) && (
        <p className="error" role="alert">
          {error || "Could not load your preferences."}{" "}
          <button className="retro-btn" onClick={() => setRetry((n) => n + 1)}>Retry</button>
        </p>
      )}

      {/* ---------- Your Sets ---------- */}
      <h2 className="section-title">Your Sets</h2>
      <div className="create-btn-area">
        <button
          className="retro-btn primary"
          data-tour="create-btn"
          onClick={() => navigate("/sets/new")}
        >
          [ + Create New Set ]
        </button>
      </div>

      {!panels ? (
        !error && <p className="loading">Loading sets...</p>
      ) : panels.length === 0 ? (
        <p className="placeholder">You haven't created any sets yet.</p>
      ) : (
        <div className="recent-panels">
          {panels.map(({ set, counts, days }) => {
            const total = set.items.length;
            const pct = total ? Math.round((counts.learnt / total) * 100) : 0;
            const studyPath = !set.readError && deleting !== set.id ? `/sets/${set.id}` : null;
            return (
              <article key={set.id} className="recent-panel">
                <h3>{studyPath ? <Link to={studyPath}>{set.name}</Link> : set.name}</h3>
                {set.readError && <p className="error">{set.readError}</p>}
                <table className="retro-table">
                  <tbody>
                    {!set.readError && (
                      <>
                        <tr className="no-hover">
                          <td>Items</td>
                          <td>{total}</td>
                        </tr>
                        <tr className="no-hover">
                          <td>Learnt</td>
                          <td>{counts.learnt} / {total} ({pct}%)</td>
                        </tr>
                        <tr className="no-hover">
                          <td>Skipped</td>
                          <td>{counts.skipped}</td>
                        </tr>
                        <tr className="no-hover">
                          <td>Days learnt</td>
                          <td>{days?.total ? `${days.done}/${days.total}` : "—"}</td>
                        </tr>
                      </>
                    )}
                    <tr className="no-hover">
                      <td>Created</td>
                      <td>{formatDate(set.createdAt)}</td>
                    </tr>
                    <tr className="no-hover">
                      <td>Last accessed</td>
                      <td>{formatDate(set.lastAccessedAt)}</td>
                    </tr>
                  </tbody>
                </table>
                {!set.readError && (
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${pct}%` }} />
                  </div>
                )}
                <div className="set-actions-row">
                  {studyPath && <Link to={studyPath}>[ Study this set &gt;&gt; ]</Link>}
                  <button
                    className="delete-link"
                    disabled={!!deleting}
                    aria-label={`Delete ${set.name}`}
                    onClick={() => void confirmDelete(set)}
                  >
                    {deleting === set.id ? "Deleting…" : "[Delete]"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* ---------- Settings modal ---------- */}
      {showSettings && (
        <div className="modal-overlay" onClick={closeSettings}>
          <div role="dialog" aria-modal="true" aria-label="Settings" className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>⚙ Settings</h3>
              <button className="retro-btn" data-tour="close-settings" onClick={closeSettings}>
                [ Close ]
              </button>
            </div>
            {prefs ? (
              <GlobalSettings prefs={prefs} onSave={async (p) => {
                await handleSaveSettings(p);
                setGuide((current) => current === 6 ? 7 : current);
              }} />
            ) : (
              <p className="loading">Loading preferences...</p>
            )}
          </div>
        </div>
      )}

      <LegalLinks />
      {guide !== null && (
        <TutorialPopover
          targetSelector={`[data-tour='${SETTINGS_GUIDE[guide][0]}']`}
          title="Settings & flashcard display"
          body={SETTINGS_GUIDE[guide][1]}
          stepNumber={guide + 1} totalSteps={SETTINGS_GUIDE.length}
          primaryLabel={guide > 0 && guide < 6 ? "Continue guide" : undefined}
          onPrimary={() => setGuide(guide + 1)}
          onSkip={() => setGuide(null)}
        />
      )}
      {prefs && !prefs.hasSeenCreateSetTutorial && guide === null && !showSettings && (
        <TutorialPopover
          targetSelector="[data-tour='create-btn']"
          body="Welcome to HSK Learner! Tap here to create a new set."
          placement="bottom"
          stepNumber={1}
          totalSteps={16}
          onSkip={() => {
            void setTutorial(true);
          }}
        />
      )}
    </div>
  );
}

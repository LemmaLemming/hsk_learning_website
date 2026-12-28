import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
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
  const recent = (sets ?? [])
    .filter((s) => s.lastAccessedAt && !s.readError)
    .sort((a, b) => dateMillis(b.lastAccessedAt) - dateMillis(a.lastAccessedAt))
    .slice(0, 2);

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

  const allCounts = sets
    ? {
      learnt: sets.reduce((n, s) => n + statusCounts(s).learnt, 0),
      skipped: sets.reduce((n, s) => n + statusCounts(s).skipped, 0),
    }
    : null;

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
                across {sets?.length ?? 0} set{sets?.length === 1 ? "" : "s"}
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

      {/* ---------- Pick Up Where You Left Off ---------- */}
      <h2 className="section-title">Pick Up Where You Left Off</h2>
      {!sets ? null : recent.length === 0 ? (
        <p className="placeholder">No recent sets. Open a set below to start studying.</p>
      ) : (
        <div className="recent-panels">
          {recent.map((set) => {
            const counts = statusCounts(set);
            const total = set.items?.length ?? 0;
            const pct = total > 0 ? Math.round((counts.learnt / total) * 100) : 0;
            return (
              <div key={set.id} className="recent-panel">
                <h3>{set.name}</h3>
                <table className="retro-table">
                  <tbody>
                    <tr className="no-hover">
                      <td>Items</td>
                      <td>{total}</td>
                    </tr>
                    <tr className="no-hover">
                      <td>Learnt</td>
                      <td>
                        {counts.learnt} / {total} ({pct}%)
                      </td>
                    </tr>
                    <tr className="no-hover">
                      <td>Last accessed</td>
                      <td>{formatDate(set.lastAccessedAt)}</td>
                    </tr>
                  </tbody>
                </table>
                <div className="progress-track">
                  <div
                    className="progress-fill"
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="set-actions-row">
                  <Link to={`/sets/${set.id}`}>[ Study this set &gt;&gt; ]</Link>
                </div>
              </div>
            );
          })}
        </div>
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

      {sets === null ? (
        !error && <p className="loading">Loading sets...</p>
      ) : sets.length === 0 ? (
        <p className="placeholder">You haven't created any sets yet.</p>
      ) : (
        <table className="retro-table sets-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Name</th>
              <th>Items</th>
              <th>Learnt</th>
              <th>Skipped</th>
              <th>Created</th>
              <th>Days learnt</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {sets.map((set, i) => {
              const counts = statusCounts(set);
              const total = set.items?.length ?? 0;
              return (
                <tr key={set.id} onClick={() => {
                  if (!set.readError && deleting !== set.id) navigate(`/sets/${set.id}`);
                }}>
                  <td data-label="Number">{i + 1}</td>
                  <td className="set-name-cell" data-label="Set">
                    {set.readError ? <span className="error">{set.name} — {set.readError}</span>
                      : deleting === set.id ? set.name
                      : <Link to={`/sets/${set.id}`} onClick={(e) => e.stopPropagation()}>{set.name}</Link>}
                  </td>
                  <td data-label="Items">{set.readError ? "—" : total}</td>
                  <td data-label="Learnt">{set.readError ? "—" : counts.learnt}</td>
                  <td data-label="Skipped">{set.readError ? "—" : counts.skipped}</td>
                  <td data-label="Created">{formatDate(set.createdAt)}</td>
                  <td data-label="Days learnt">
                    {(() => {
                      const info = daysLearntInfo(set.items, set.subsetSize);
                      return info?.total ? `${info.done}/${info.total}` : "—";
                    })()}
                  </td>
                  <td className="actions-cell" data-label="Actions" onClick={(e) => e.stopPropagation()}>
                    <button className="delete-link" disabled={!!deleting}
                      aria-label={`Delete ${set.name}`} onClick={() => void confirmDelete(set)}>
                      {deleting === set.id ? "Deleting…" : "[Delete]"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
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
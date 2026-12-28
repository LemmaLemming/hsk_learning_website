import { useState } from "react";
import TutorialPopover from "./TutorialPopover";
import { characterFor, displayFor } from "../utils/vocab";
import { keyOf } from "../utils/study";
import type {
  CharacterType,
  FlashcardField,
  HydratedVocabItem,
  VisibleField,
  VocabStatus,
} from "../types";

const FIELD_LABELS: Record<VisibleField, string> = {
  pinyin: "Pinyin",
  toneNumber: "Tone number",
  wadeGiles: "Wade-Giles",
  bopomofo: "Bopomofo",
  gwoyeu: "Gwoyeu",
  meaning: "Meaning",
  partsOfSpeech: "Parts of speech",
  radical: "Radical",
  frequency: "Frequency",
  classifiers: "Classifiers",
};

interface Props {
  deck: HydratedVocabItem[];
  deckIndex: number;
  roundLabel: string;
  characterType: CharacterType;
  frontFields: FlashcardField[];
  backFields: FlashcardField[];
  onGrade: (key: string, status: VocabStatus) => void;
  tutorialLabels: boolean;
  onTutorialCompleted: () => void;
}

const GUIDE = [
  ["flashcard", "Tap the card to see the answer."],
  ["fc-learnt", "Choose Learnt when you recall a word. You can review it later in Learnt."],
  ["fc-skip", "Skip removes the word from daily study. A later word takes its place when available. Review it under Skipped."],
  ["fc-notlearnt", "Choose Not Learnt to practise a word again. It goes to the back of your daily queue."],
];

export default function FlashcardDeck({
  deck,
  deckIndex,
  roundLabel,
  characterType,
  frontFields,
  backFields,
  onGrade,
  tutorialLabels,
  onTutorialCompleted,
}: Props) {
  const [viewIndex, setViewIndex] = useState(0);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const current = deck[viewIndex];
  if (!current) return null;
  const key = keyOf(current.item);
  const flipped = revealed === key;

  const handleFlip = () => {
    setRevealed(flipped ? null : key);
    if (tutorialLabels && step === 0) setStep(1);
  };

  const browse = (index: number) => {
    if (!deck[index]) return;
    setRevealed(null);
    setViewIndex(index);
  };

  const grade = (status: VocabStatus) => {
    if (!flipped) return;
    if (tutorialLabels) {
      if (step === 1 && status === "learnt") setStep(2);
      if (step === 2 && status === "skipped") setStep(3);
      if (step === 3 && status === "unlearned") onTutorialCompleted();
    }
    browse(0);
    onGrade(key, status);
  };

  const fields = (selection: FlashcardField[]) => {
    if (!selection.length) return null;
    const values = selection.map((field) => {
      if (field === "character") {
        return (
          <span key={field} className="flashcard-char">
            {characterFor(current.entry, characterType)}
          </span>
        );
      }
      const value = displayFor(current.entry, field);
      if (!value) return null;
      return (
        <span key={field} className="flashcard-field">
          <span className="flashcard-field-label">{FIELD_LABELS[field]}:</span>
          {value}
        </span>
      );
    });
    return values.some(Boolean) ? values : (
      <span className="flashcard-field">No data for these fields.</span>
    );
  };

  return (
    <>
      <p className="flashcard-meta" aria-live="polite">
        {roundLabel} {deckIndex} &mdash; {deck.length} card
        {deck.length === 1 ? "" : "s"} remaining
      </p>

      <div className="flashcard-nav">
        <button
          type="button"
          className="flashcard-nav-btn"
          onClick={() => browse(viewIndex - 1)}
          disabled={viewIndex <= 0}
          aria-label="Previous card"
          title="Previous card"
        >
          ‹ Prev card
        </button>
        <div className="flashcard-scene">
          <div className="flashcard-stack">
            <div className="flashcard-ghost" aria-hidden="true" />
            <div className="flashcard-ghost" aria-hidden="true" />
            {/* A new word must never inherit the previous word's in-flight
                rotation. Its answer does not exist in the DOM until tapped. */}
            <div
              key={key}
              className={`flashcard-wrapper${flipped ? " is-flipped" : ""}`}
              onClick={handleFlip}
              role="button"
              aria-label={flipped ? "Show question" : "Reveal answer"}
              aria-pressed={flipped}
              aria-describedby="flashcard-visible-face"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  if (!e.repeat) handleFlip();
                }
              }}
              data-tour="flashcard"
            >
              <div
                className="flashcard-face front"
                id={flipped ? undefined : "flashcard-visible-face"}
                aria-hidden={flipped}
              >
                {fields(frontFields)}
              </div>
              {flipped && (
                <div className="flashcard-face back" id="flashcard-visible-face">
                  {fields(backFields)}
                </div>
              )}
            </div>
          </div>
        </div>

        <button
          type="button"
          className="flashcard-nav-btn"
          onClick={() => browse(viewIndex + 1)}
          disabled={viewIndex >= deck.length - 1}
          aria-label="Next card"
          title="Next card"
        >
          Next card ›
        </button>
      </div>

      {(flipped || (tutorialLabels && step > 0)) && (
        <div className="flashcard-actions">
          <button
            className="flashcard-status-btn learnt"
            disabled={!flipped}
            onClick={() => grade("learnt")}
            data-tour="fc-learnt"
          >
            Learnt ✓
          </button>
          <button
            className="flashcard-status-btn skipped"
            disabled={!flipped}
            onClick={() => grade("skipped")}
            data-tour="fc-skip"
          >
            Skip →
          </button>
          <button
            className="flashcard-status-btn unlearned"
            disabled={!flipped}
            onClick={() => grade("unlearned")}
            data-tour="fc-notlearnt"
          >
            Not Learnt ✗
          </button>
        </div>
      )}

      {tutorialLabels && (
        <TutorialPopover
          targetSelector={`[data-tour='${GUIDE[step][0]}']`}
          body={GUIDE[step][1]}
          placement={step ? "top" : "bottom"}
          stepNumber={13 + step}
          totalSteps={16}
          primaryLabel={step === 0 ? undefined : step === 3 ? "Finish" : "Continue guide"}
          onPrimary={step === 3 ? onTutorialCompleted : () => setStep(step + 1)}
          onSkip={onTutorialCompleted}
        />
      )}
    </>
  );
}

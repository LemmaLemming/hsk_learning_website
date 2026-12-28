import { useState } from "react";
import {
  ALL_VISIBLE_FIELDS,
  PAGE_SIZES,
  DEFAULT_FLASHCARD_FRONT_FIELDS,
  DEFAULT_FLASHCARD_BACK_FIELDS,
  type CharacterType,
  type PageSize,
  type UserPreferences,
  type FlashcardField,
  type VisibleField,
} from "../types";

import { AccountSettings } from "./Information";
import { enabled, showPrivacyOptions } from "../services/ads";

const CARD_FIELDS: FlashcardField[] = ["character", ...ALL_VISIBLE_FIELDS];
const FIELD_LABELS: Record<FlashcardField, string> = {
  character: "Chinese characters",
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
  prefs: UserPreferences;
  onSave: (prefs: {
    characterType: CharacterType;
    visibleFields: VisibleField[];
    flashcardFrontFields: FlashcardField[];
    flashcardBackFields: FlashcardField[];
    pageSize: PageSize;
  }) => Promise<void> | void;
}

export default function GlobalSettings({ prefs, onSave }: Props) {
  const [characterType, setCharacterType] = useState<CharacterType>(
    prefs.characterType
  );
  const [visibleFields, setVisibleFields] = useState<VisibleField[]>(
    prefs.visibleFields
  );
  const [flashcardFrontFields, setFlashcardFrontFields] = useState<
    FlashcardField[]
  >(prefs.flashcardFrontFields ?? DEFAULT_FLASHCARD_FRONT_FIELDS);
  const [flashcardBackFields, setFlashcardBackFields] = useState<
    FlashcardField[]
  >(prefs.flashcardBackFields ?? DEFAULT_FLASHCARD_BACK_FIELDS);
  const [pageSize, setPageSize] = useState<PageSize>(
    (PAGE_SIZES as readonly number[]).includes(prefs.pageSize)
      ? (prefs.pageSize as PageSize)
      : 50
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [privacyBusy, setPrivacyBusy] = useState(false);
  const [privacyError, setPrivacyError] = useState("");
  const [saved, setSaved] = useState(false);

  const openPrivacy = async () => {
    setPrivacyError("");
    setPrivacyBusy(true);
    try {
      await showPrivacyOptions();
    } catch {
      setPrivacyError(navigator.onLine
        ? "Advertising privacy choices are unavailable right now. Please try again later."
        : "Connect to the internet to load advertising privacy choices.");
    } finally {
      setPrivacyBusy(false);
    }
  };

  const toggleField = (field: VisibleField) => {
    setSaved(false);
    setVisibleFields((prev) =>
      prev.includes(field)
        ? prev.filter((f) => f !== field)
        : [...prev, field]
    );
  };

  const handleSave = async () => {
    if (!flashcardFrontFields.length && !flashcardBackFields.length) {
      setError("Select at least one field so both sides are not blank.");
      setSaved(false);
      return;
    }
    setSaving(true);
    setError("");
    setSaved(false);
    try {
      await onSave({
        characterType,
        visibleFields,
        flashcardFrontFields,
        flashcardBackFields,
        pageSize,
      });
      setSaved(true);
    } catch {
      setError("Could not save preferences. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="settings">
      <h2>Display preferences</h2>
      {enabled && <>
        <button type="button" className="btn" disabled={privacyBusy} onClick={openPrivacy}>
          {privacyBusy ? "Opening privacy choices…" : "Advertising privacy choices"}
        </button>
        {privacyError && <p role="alert">{privacyError}</p>}
      </>}

      <div className="setting-group" data-tour="character-type">
        <label className="setting-label">Character type</label>
        <div className="toggle-row">
          <button
            className={`btn ${characterType === "simplified" ? "active" : ""}`}
            onClick={() => {
              setSaved(false);
              setCharacterType("simplified");
            }}
          >
            Simplified
          </button>
          <button
            className={`btn ${characterType === "traditional" ? "active" : ""}`}
            onClick={() => {
              setSaved(false);
              setCharacterType("traditional");
            }}
          >
            Traditional
          </button>
        </div>
      </div>

      <div className="setting-group" data-tour="visible-fields">
        <label className="setting-label">Visible fields</label>
        <div className="check-list">
          {ALL_VISIBLE_FIELDS.map((field) => (
            <label key={field} className="check-item">
              <input
                type="checkbox"
                checked={visibleFields.includes(field)}
                onChange={() => toggleField(field)}
              />
              <span>{FIELD_LABELS[field]}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="setting-group" data-tour="page-size">
        <label className="setting-label">Cards per page</label>
        <div className="toggle-row">
          {PAGE_SIZES.map((size) => (
            <button
              key={size}
              className={`btn ${pageSize === size ? "active" : ""}`}
              onClick={() => {
                setSaved(false);
                setPageSize(size);
              }}
            >
              {size}
            </button>
          ))}
        </div>
      </div>

      <div className="setting-group" data-tour="flashcard-front">
        <label className="setting-label">Flashcard front (before flip)</label>
        <p className="setting-note">Leave a side unchecked to keep it blank.</p>
        <div className="check-list">
          {CARD_FIELDS.map((field) => (
            <label key={field} className="check-item">
              <input
                type="checkbox"
                checked={flashcardFrontFields.includes(field)}
                onChange={() => {
                  setSaved(false);
                  setFlashcardFrontFields((prev) =>
                    prev.includes(field)
                      ? prev.filter((f) => f !== field)
                      : [...prev, field]
                  );
                }}
              />
              <span>{FIELD_LABELS[field]}</span>
            </label>
          ))}
        </div>
      </div>

      <div className="setting-group" data-tour="flashcard-back">
        <label className="setting-label">Flashcard back (after flip)</label>
        <div className="check-list">
          {CARD_FIELDS.map((field) => (
            <label key={field} className="check-item">
              <input
                type="checkbox"
                checked={flashcardBackFields.includes(field)}
                onChange={() => {
                  setSaved(false);
                  setFlashcardBackFields((prev) =>
                    prev.includes(field)
                      ? prev.filter((f) => f !== field)
                      : [...prev, field]
                  );
                }}
              />
              <span>{FIELD_LABELS[field]}</span>
            </label>
          ))}
        </div>
      </div>

      {error && <p role="alert">{error}</p>}
      <button data-tour="settings-save" className="btn primary" onClick={handleSave} disabled={saving}>
        {saving ? "Saving…" : "Save"}
      </button>
      {saved && <span role="status" className="saved">Saved ✓</span>}
      <AccountSettings />
    </div>
  );
}

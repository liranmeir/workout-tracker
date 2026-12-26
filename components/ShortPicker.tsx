"use client";

import { useState } from "react";
import { canonicalVideoUrl, shortsSearchUrl, youtubeIdFromText } from "@/lib/youtube";
import VideoDemo from "./VideoDemo";

/** Reads a YouTube link from the clipboard. Null if the browser refuses or there's no link there. */
export async function pasteYoutubeLink(): Promise<string | null> {
  try {
    return canonicalVideoUrl(await navigator.clipboard.readText());
  } catch {
    return null;
  }
}

/**
 * The Shorts field: watch the current Short right here, replace it with one tap from the clipboard,
 * or search YouTube for this exercise. The raw link stays available behind "עריכה ידנית".
 */
export default function ShortPicker({ value, name, onChange }: { value: string; name: string; onChange: (url: string) => void }) {
  const [manual, setManual] = useState(false);
  const [hint, setHint] = useState<string | null>(null);
  const id = youtubeIdFromText(value);

  const paste = async () => {
    setHint(null);
    const url = await pasteYoutubeLink();
    if (url) onChange(url);
    else {
      setHint("לא מצאתי קישור יוטיוב בלוח. אפשר להדביק אותו כאן:");
      setManual(true);
    }
  };

  return (
    <div className="short-pick stack" style={{ gap: 8 }}>
      <span className="meta">סרטון Shorts</span>
      <div className="short-row">
        {id ? <VideoDemo videoId={id} name={name} size="md" /> : <span className="short-empty">אין Short</span>}
        <div className="short-actions">
          <button type="button" className="btn small" onClick={paste}>
            📋 {id ? "החלף מהלוח" : "הדבק מהלוח"}
          </button>
          <a className="btn small" href={shortsSearchUrl(name || "exercise")} target="_blank" rel="noopener noreferrer">
            🔍 חיפוש ביוטיוב
          </a>
          {id && (
            <button type="button" className="btn small danger" onClick={() => onChange("")}>
              הסר
            </button>
          )}
          <button type="button" className="linkish" onClick={() => setManual((m) => !m)} aria-expanded={manual}>
            {manual ? "סגור עריכה ידנית" : "עריכה ידנית"}
          </button>
        </div>
      </div>
      {hint && <span className="meta">{hint}</span>}
      {manual && (
        <input
          dir="ltr"
          inputMode="url"
          aria-label="קישור Shorts"
          value={value}
          placeholder="https://youtube.com/shorts/…"
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {value && !id && <span className="meta">צריך קישור של YouTube</span>}
    </div>
  );
}

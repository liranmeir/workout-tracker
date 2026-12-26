// YouTube links written in an exercise's tip (e.g. "סרטון הדגמה: https://youtube.com/shorts/ID").
// When one is present the tracker shows the video instead of the two-frame demo.
const VIDEO_URL = /(?:youtube\.com\/(?:shorts|embed|watch\?(?:[^\s]*&)?v=)\/?|youtu\.be\/)([\w-]{11})/;

export function youtubeIdFromText(text: string | null | undefined): string | null {
  if (!text) return null;
  const m = text.match(VIDEO_URL);
  return m ? m[1] : null;
}

// Cue lines shown behind "דגשים", without lines that only hold a video link.
export function cuesWithoutVideo(cues: string[]): string[] {
  return cues.filter((c) => !VIDEO_URL.test(c));
}

/** A YouTube link found anywhere in text (e.g. a share sheet's "Check this out https://…"), in canonical form. */
export function canonicalVideoUrl(text: string | null | undefined): string | null {
  if (!text) return null;
  const id = youtubeIdFromText(text);
  if (!id) return null;
  const m = text.match(VIDEO_URL);
  return m && /shorts/i.test(m[0]) ? `https://youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`;
}

/** YouTube search for an exercise's Shorts, opened in the YouTube app / a new tab. */
export function shortsSearchUrl(exerciseName: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${exerciseName.trim()} shorts`)}`;
}

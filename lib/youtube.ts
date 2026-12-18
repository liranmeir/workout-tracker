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

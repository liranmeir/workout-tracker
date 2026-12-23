// A YouTube Short (or video) shown in place of the two-frame demo.
// Portrait box, loads the player only when the card is near the viewport.
export default function VideoDemo({ videoId, name }: { videoId: string; name: string }) {
  return (
    <span className="video-demo">
      <iframe
        src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?rel=0&playsinline=1`}
        title={`הדגמה: ${name}`}
        loading="lazy"
        allow="accelerometer; encrypted-media; picture-in-picture; clipboard-write"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </span>
  );
}

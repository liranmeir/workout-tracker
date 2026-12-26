import { describe, expect, it } from "vitest";
import { cuesWithoutVideo, youtubeIdFromText } from "../youtube";

describe("youtubeIdFromText", () => {
  it("reads the id from shorts, watch, embed and youtu.be links", () => {
    expect(youtubeIdFromText("https://youtube.com/shorts/or1frhkjBDc?si=abc")).toBe("or1frhkjBDc");
    expect(youtubeIdFromText("https://www.youtube.com/watch?v=axgv7H_VQOo")).toBe("axgv7H_VQOo");
    expect(youtubeIdFromText("https://www.youtube.com/watch?feature=share&v=axgv7H_VQOo")).toBe("axgv7H_VQOo");
    expect(youtubeIdFromText("https://www.youtube.com/embed/axgv7H_VQOo")).toBe("axgv7H_VQOo");
    expect(youtubeIdFromText("https://youtu.be/axgv7H_VQOo")).toBe("axgv7H_VQOo");
  });
  it("finds the link inside a multi-line tip", () => {
    expect(youtubeIdFromText("גב ישר\nסרטון הדגמה: https://youtube.com/shorts/hWbUlkb5Ms4")).toBe("hWbUlkb5Ms4");
  });
  it("returns null without a usable video link", () => {
    expect(youtubeIdFromText(null)).toBeNull();
    expect(youtubeIdFromText("")).toBeNull();
    expect(youtubeIdFromText("גב ישר, מרפקים ב-45°")).toBeNull();
    expect(youtubeIdFromText("https://youtube.com/shorts/short")).toBeNull();
    expect(youtubeIdFromText("https://example.com/video/axgv7H_VQOo")).toBeNull();
  });
});

describe("cuesWithoutVideo", () => {
  it("drops lines that only carry a video link and keeps the other cues", () => {
    expect(
      cuesWithoutVideo(["גב ישר", "סרטון הדגמה: https://youtube.com/shorts/hWbUlkb5Ms4", "2 חזרות ברזרבה"]),
    ).toEqual(["גב ישר", "2 חזרות ברזרבה"]);
  });
  it("leaves cues unchanged when there is no link", () => {
    expect(cuesWithoutVideo(["נחיתה רכה"])).toEqual(["נחיתה רכה"]);
  });
});

import { canonicalVideoUrl, shortsSearchUrl } from "../youtube";

describe("canonicalVideoUrl", () => {
  it("finds a link inside shared text", () => {
    expect(canonicalVideoUrl("תראה את זה https://youtube.com/shorts/qM5jviFhw9U?si=XYZ")).toBe("https://youtube.com/shorts/qM5jviFhw9U");
    expect(canonicalVideoUrl("https://youtu.be/axgv7H_VQOo")).toBe("https://www.youtube.com/watch?v=axgv7H_VQOo");
  });
  it("returns null without a YouTube link", () => {
    expect(canonicalVideoUrl("just text")).toBeNull();
    expect(canonicalVideoUrl(null)).toBeNull();
  });
});

describe("shortsSearchUrl", () => {
  it("searches the exercise name with 'shorts'", () => {
    expect(shortsSearchUrl(" פייס פול ")).toBe("https://www.youtube.com/results?search_query=%D7%A4%D7%99%D7%99%D7%A1%20%D7%A4%D7%95%D7%9C%20shorts");
  });
});

import { describe, expect, it } from "vitest";
import { mcpUrl, nextTag, startLabel } from "../labels";

describe("startLabel", () => {
  it("offers to start or continue", () => {
    expect(startLabel(false)).toBe("◀ התחל אימון");
    expect(startLabel(true)).toBe("◀ המשך אימון");
  });
});

describe("nextTag", () => {
  it("tells apart a coming workout from one in progress", () => {
    expect(nextTag(false)).toBe("האימון הבא");
    expect(nextTag(true)).toBe("אימון בעיצומו");
  });
});

describe("mcpUrl", () => {
  it("joins origin and key", () => {
    expect(mcpUrl("https://workout.liranmeir.com", "abc_DEF-123")).toBe("https://workout.liranmeir.com/api/mcp/abc_DEF-123");
    expect(mcpUrl("https://x.dev/", "k")).toBe("https://x.dev/api/mcp/k");
  });
});

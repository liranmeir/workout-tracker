import { beforeEach, describe, expect, it, vi } from "vitest";

const watchUser = vi.fn();
vi.mock("../watch", async (orig) => ({ ...(await orig<typeof import("../watch")>()), watchUser: (r: Request) => watchUser(r) }));
vi.mock("../db", () => ({ db: () => ({}) }));

import { WatchError } from "../watch";
import { handleWatch, intParam, jsonBody } from "../watchRoute";

const req = (body?: string) => new Request("https://x/api/watch", { method: "POST", body });
const user = { id: 1, username: "liran", name: "לירן" };

beforeEach(() => watchUser.mockReset());

describe("handleWatch", () => {
  it("is 401 without a valid token and never runs the handler", async () => {
    watchUser.mockResolvedValue(undefined);
    const fn = vi.fn();
    expect((await handleWatch(req(), fn)).status).toBe(401);
    expect(fn).not.toHaveBeenCalled();
  });
  it("returns the handler's data as JSON, or ok:true", async () => {
    watchUser.mockResolvedValue(user);
    expect(await (await handleWatch(req(), async (u) => ({ id: u.id }))).json()).toEqual({ id: 1 });
    expect(await (await handleWatch(req(), async () => undefined)).json()).toEqual({ ok: true });
  });
  it("maps WatchError to its status and other errors to 500", async () => {
    watchUser.mockResolvedValue(user);
    const r = await handleWatch(req(), async () => {
      throw new WatchError(404, "session not found");
    });
    expect([r.status, await r.json()]).toEqual([404, { error: "session not found" }]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r2 = await handleWatch(req(), async () => {
      throw new Error("db down");
    });
    expect([r2.status, await r2.json()]).toEqual([500, { error: "server error" }]);
  });
});

describe("jsonBody / intParam", () => {
  it("parses an object body", async () => expect(await jsonBody(req('{"workoutId":3}'))).toEqual({ workoutId: 3 }));
  it("is a 400 for malformed or non-object bodies", async () => {
    for (const b of ["{", "[1]", "3", ""]) await expect(jsonBody(req(b))).rejects.toMatchObject({ status: 400 });
  });
  it("accepts positive integers from strings or numbers", () => {
    expect(intParam("12", "id")).toBe(12);
    expect(intParam(5, "id")).toBe(5);
  });
  it("rejects anything else", () => {
    for (const v of ["0", "-1", "1.5", "abc", null, undefined, 2.5]) expect(() => intParam(v, "id")).toThrow(WatchError);
  });
});

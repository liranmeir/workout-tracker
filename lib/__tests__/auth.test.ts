import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./helpers/fakeDb";

const { store, cookieJar, redirect } = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    store,
    cookieJar: {
      get: (k: string) => (store.has(k) ? { value: store.get(k)! } : undefined),
      set: vi.fn((k: string, v: string, _opts?: Record<string, unknown>) => void store.set(k, v)),
      delete: vi.fn((k: string) => void store.delete(k)),
    },
    redirect: vi.fn((to: string) => {
      throw new Error(`REDIRECT:${to}`);
    }),
  };
});

let fake = createFakeDb();
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => cookieJar }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("../db", () => ({ db: () => fake.db }));

import { currentUserId, isAuthed, requireAdmin, requireLogin, requireUser, signIn, signOut, switchProfile } from "../auth";
import { hashPassword } from "../users";

const row = (id: number, username: string, passwordHash: string | null = null) => [{ id, username, passwordHash }];

beforeEach(() => {
  store.clear();
  vi.clearAllMocks();
  fake = createFakeDb();
  vi.stubEnv("AUTH_SECRET", "test-secret");
  vi.stubEnv("APP_PASSWORD", "hunter2");
  vi.stubEnv("APP_PASSWORD_ASI", "asi-pass");
});

describe("signIn", () => {
  it("rejects a wrong password and sets no cookie", async () => {
    fake.queue("select", row(1, "liran"));
    expect(await signIn("liran", "nope")).toBe(false);
    expect(cookieJar.set).not.toHaveBeenCalled();
  });
  it("rejects another user's password", async () => {
    fake.queue("select", row(2, "asi"), row(1, "liran"));
    expect(await signIn("asi", "hunter2")).toBe(false);
    expect(await signIn("liran", "asi-pass")).toBe(false);
  });
  it("rejects an empty username or password without querying", async () => {
    expect(await signIn("noone", "")).toBe(false);
    expect(await signIn("  ", "x")).toBe(false);
    expect(fake.calls).toHaveLength(0);
  });
  it("rejects a valid env password when the user row is missing", async () => {
    fake.queue("select", []);
    expect(await signIn("asi", "asi-pass")).toBe(false);
  });
  it("sets an httpOnly cookie carrying the user id", async () => {
    fake.queue("select", row(2, "asi"));
    expect(await signIn("  ASI ", "asi-pass")).toBe(true);
    expect(cookieJar.set.mock.calls[0][2]).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    expect(await currentUserId()).toBe(2);
    expect(await isAuthed()).toBe(true);
  });
  it("logs in a DB-only user with their stored hash", async () => {
    fake.queue("select", row(4, "ben", hashPassword("goal10")));
    expect(await signIn("ben", "goal10")).toBe(true);
    expect(await currentUserId()).toBe(4);
  });
  it("clears a leftover profile switch", async () => {
    store.set("wt_as", "4.abc");
    fake.queue("select", row(1, "liran"));
    await signIn("liran", "hunter2");
    expect(store.has("wt_as")).toBe(false);
  });
});

describe("currentUserId / requireUser", () => {
  it("is null without a cookie and requireUser redirects to /login", async () => {
    expect(await currentUserId()).toBeNull();
    await expect(requireUser()).rejects.toThrow("REDIRECT:/login");
  });
  it("is null for a forged cookie", async () => {
    store.set("wt_auth", "forged");
    expect(await currentUserId()).toBeNull();
  });
  it("cannot switch users by editing the id in the cookie", async () => {
    fake.queue("select", row(2, "asi"));
    await signIn("asi", "asi-pass");
    store.set("wt_auth", store.get("wt_auth")!.replace(/^2\./, "1."));
    expect(await currentUserId()).toBeNull();
  });
  it("returns the id for a valid cookie", async () => {
    fake.queue("select", row(1, "liran"));
    await signIn("liran", "hunter2");
    expect(await requireUser()).toBe(1);
  });
  it("invalidates cookies when the secret changes", async () => {
    fake.queue("select", row(1, "liran"));
    await signIn("liran", "hunter2");
    vi.stubEnv("AUTH_SECRET", "other-secret");
    expect(await isAuthed()).toBe(false);
  });
  it("throws when AUTH_SECRET is missing", async () => {
    fake.queue("select", row(1, "liran"));
    vi.stubEnv("AUTH_SECRET", "");
    await expect(signIn("liran", "hunter2")).rejects.toThrow("AUTH_SECRET");
  });
});

describe("signOut", () => {
  it("removes both cookies", async () => {
    fake.queue("select", row(1, "liran"));
    await signIn("liran", "hunter2");
    store.set("wt_as", "4.abc");
    await signOut();
    expect(await isAuthed()).toBe(false);
    expect(store.has("wt_as")).toBe(false);
  });
});

async function loginAsLiran() {
  fake.queue("select", row(1, "liran"));
  await signIn("liran", "hunter2");
}

describe("profile switching", () => {
  it("requireUser is the login user when nothing was switched", async () => {
    await loginAsLiran();
    expect(await requireUser()).toBe(1);
    expect(await requireLogin()).toBe(1);
  });
  it("switches to a child the user is guardian of", async () => {
    await loginAsLiran();
    fake.queue("select", [{ id: 4 }]); // guardian check in switchProfile
    expect(await switchProfile(4)).toBe(true);
    fake.queue("select", [{ id: 4 }]); // guardian check in requireUser
    expect(await requireUser()).toBe(4);
    expect(await requireLogin()).toBe(1);
  });
  it("refuses a profile the user is not guardian of", async () => {
    await loginAsLiran();
    fake.queue("select", []);
    expect(await switchProfile(2)).toBe(false);
    expect(store.has("wt_as")).toBe(false);
    expect(await requireUser()).toBe(1);
  });
  it("falls back to the login user when guardianship was removed", async () => {
    await loginAsLiran();
    fake.queue("select", [{ id: 4 }]);
    await switchProfile(4);
    fake.queue("select", []);
    expect(await requireUser()).toBe(1);
  });
  it("ignores a forged or edited switch cookie without querying", async () => {
    await loginAsLiran();
    fake.queue("select", [{ id: 4 }]);
    await switchProfile(4);
    store.set("wt_as", store.get("wt_as")!.replace(/^4\./, "2."));
    const before = fake.calls.length;
    expect(await requireUser()).toBe(1);
    expect(fake.calls.length).toBe(before);
  });
  it("a switch cookie from another login does not apply", async () => {
    await loginAsLiran();
    fake.queue("select", [{ id: 4 }]);
    await switchProfile(4);
    const asCookie = store.get("wt_as")!;
    fake.queue("select", row(2, "asi"));
    await signIn("asi", "asi-pass");
    store.set("wt_as", asCookie);
    expect(await requireUser()).toBe(2);
  });
  it("switching to yourself clears the switch", async () => {
    await loginAsLiran();
    fake.queue("select", [{ id: 4 }]);
    await switchProfile(4);
    expect(await switchProfile(1)).toBe(true);
    expect(store.has("wt_as")).toBe(false);
  });
  it("requires a login", async () => {
    await expect(switchProfile(4)).rejects.toThrow("REDIRECT:/login");
  });
});

describe("requireAdmin", () => {
  it("lets an admin through", async () => {
    await loginAsLiran();
    fake.queue("select", [{ isAdmin: true }]);
    expect(await requireAdmin()).toBe(1);
  });
  it("sends a non-admin home", async () => {
    await loginAsLiran();
    fake.queue("select", [{ isAdmin: false }]);
    await expect(requireAdmin()).rejects.toThrow("REDIRECT:/");
  });
});

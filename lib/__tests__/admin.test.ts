import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./helpers/fakeDb";

let fake = createFakeDb();
vi.mock("../db", () => ({ db: () => fake.db }));

import { createUser, listUsers, profilesFor, regenerateMcpKey, setGuardian, setUserPassword } from "../admin";
import { hashMcpKey, verifyPassword } from "../users";

beforeEach(() => {
  fake = createFakeDb();
});

describe("listUsers", () => {
  it("reports credentials from the DB or env without returning hashes", async () => {
    fake.queue("select", [
      { id: 1, username: "liran", name: "לירן", isAdmin: true, guardianId: null, passwordHash: null, mcpKeyHash: null },
      { id: 4, username: "ben", name: "בן", isAdmin: false, guardianId: 1, passwordHash: "scrypt$a$b", mcpKeyHash: null },
    ]);
    const list = await listUsers({ APP_PASSWORD: "x", MCP_SECRET: "y" });
    expect(list[0]).toEqual({ id: 1, username: "liran", name: "לירן", isAdmin: true, guardianId: null, hasPassword: true, hasMcp: true });
    expect(list[1]).toMatchObject({ hasPassword: true, hasMcp: false, guardianId: 1 });
    expect(JSON.stringify(list)).not.toContain("scrypt");
  });
});

describe("createUser", () => {
  it("stores a hashed password and the guardian", async () => {
    fake.queue("select", [{ username: "liran" }]);
    fake.queue("insert", [{ id: 4 }]);
    expect(await createUser({ username: "Ben", name: "בן", password: "goal10", guardianId: 1 })).toEqual({ id: 4 });
    const v = fake.of("insert")[0].values as { username: string; passwordHash: string; guardianId: number };
    expect(v.username).toBe("ben");
    expect(v.guardianId).toBe(1);
    expect(v.passwordHash).not.toContain("goal10");
    expect(verifyPassword("goal10", v.passwordHash)).toBe(true);
  });
  it("returns the validation error and inserts nothing", async () => {
    fake.queue("select", [{ username: "ben" }]);
    expect(await createUser({ username: "ben", name: "בן", password: "goal10" })).toHaveProperty("error");
    expect(fake.of("insert")).toHaveLength(0);
  });
});

describe("setUserPassword", () => {
  it("updates the hash", async () => {
    expect(await setUserPassword(4, "newpass")).toEqual({ ok: true });
    const set = fake.of("update")[0].set as { passwordHash: string };
    expect(verifyPassword("newpass", set.passwordHash)).toBe(true);
  });
  it("rejects a short password without writing", async () => {
    expect(await setUserPassword(4, "123")).toHaveProperty("error");
    expect(fake.of("update")).toHaveLength(0);
  });
});

describe("regenerateMcpKey", () => {
  it("returns the key once and stores only its hash", async () => {
    const key = await regenerateMcpKey(4);
    const set = fake.of("update")[0].set as { mcpKeyHash: string };
    expect(set.mcpKeyHash).toBe(hashMcpKey(key));
    expect(set.mcpKeyHash).not.toBe(key);
  });
});

describe("setGuardian", () => {
  it("sets or clears the guardian", async () => {
    expect(await setGuardian(4, 1)).toEqual({ ok: true });
    expect(await setGuardian(4, null)).toEqual({ ok: true });
    expect(fake.of("update").map((c) => c.set)).toEqual([{ guardianId: 1 }, { guardianId: null }]);
  });
  it("refuses self-guardianship", async () => {
    expect(await setGuardian(4, 4)).toHaveProperty("error");
    expect(fake.of("update")).toHaveLength(0);
  });
});

describe("profilesFor", () => {
  it("puts the login user first, then their children", async () => {
    fake.queue("select", [
      { id: 1, name: "לירן", isAdmin: true, guardianId: null },
      { id: 4, name: "בן", isAdmin: false, guardianId: 1 },
    ]);
    expect(await profilesFor(1)).toEqual({ isAdmin: true, profiles: [{ id: 1, name: "לירן" }, { id: 4, name: "בן" }] });
  });
  it("a user without children has one profile and no admin", async () => {
    fake.queue("select", [{ id: 2, name: "אסי", isAdmin: false, guardianId: null }]);
    expect(await profilesFor(2)).toEqual({ isAdmin: false, profiles: [{ id: 2, name: "אסי" }] });
  });
});

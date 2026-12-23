import { describe, expect, it } from "vitest";
import {
  credentialFor,
  hashMcpKey,
  hashPassword,
  newMcpKey,
  normalizeUsername,
  passwordOk,
  userForMcpKey,
  userForSecret,
  validateNewUser,
  validatePassword,
  verifyPassword,
} from "../users";

const env = {
  APP_PASSWORD: "legacy-pass",
  MCP_SECRET: "legacy-secret-legacy-secret-1234",
  APP_PASSWORD_ASI: "asi-pass",
  MCP_SECRET_ASI: "asi-secret-asi-secret-asi-secret",
  MCP_SECRET_SHORT: "too-short",
};

describe("normalizeUsername", () => {
  it("trims and lowercases", () => expect(normalizeUsername("  Asi ")).toBe("asi"));
  it("handles null", () => expect(normalizeUsername(null)).toBe(""));
});

describe("credentialFor", () => {
  it("reads the suffixed env var", () => expect(credentialFor("APP_PASSWORD", "asi", env)).toBe("asi-pass"));
  it("falls back to the unsuffixed var only for liran", () => {
    expect(credentialFor("APP_PASSWORD", "liran", env)).toBe("legacy-pass");
    expect(credentialFor("APP_PASSWORD", "bob", env)).toBeUndefined();
  });
  it("prefers the suffixed var for liran too", () =>
    expect(credentialFor("APP_PASSWORD", "liran", { ...env, APP_PASSWORD_LIRAN: "new" })).toBe("new"));
  it("rejects usernames that could reach other env vars", () => {
    expect(credentialFor("APP_PASSWORD", "", env)).toBeUndefined();
    expect(credentialFor("APP_PASSWORD", "a-b", env)).toBeUndefined();
  });
  it("treats an empty value as unset", () => expect(credentialFor("APP_PASSWORD", "asi", { APP_PASSWORD_ASI: "" })).toBeUndefined());
});

describe("hashPassword / verifyPassword", () => {
  it("round-trips and rejects a wrong password", () => {
    const h = hashPassword("s3cret!");
    expect(h).toMatch(/^scrypt\$/);
    expect(verifyPassword("s3cret!", h)).toBe(true);
    expect(verifyPassword("s3cret?", h)).toBe(false);
  });
  it("uses a random salt", () => expect(hashPassword("same")).not.toBe(hashPassword("same")));
  it("rejects malformed hashes", () => {
    expect(verifyPassword("x", "")).toBe(false);
    expect(verifyPassword("x", "md5$a$b")).toBe(false);
    expect(verifyPassword("x", "scrypt$$")).toBe(false);
  });
});

describe("passwordOk", () => {
  it("accepts only the user's own env password when there is no DB hash", () => {
    expect(passwordOk({ username: "asi" }, "asi-pass", env)).toBe(true);
    expect(passwordOk({ username: "asi" }, "legacy-pass", env)).toBe(false);
    expect(passwordOk({ username: "liran" }, "legacy-pass", env)).toBe(true);
  });
  it("rejects everything when no password is configured", () =>
    expect(passwordOk({ username: "bob" }, "", env)).toBe(false));
  it("prefers the DB hash and stops accepting the env password", () => {
    const u = { username: "asi", passwordHash: hashPassword("from-db") };
    expect(passwordOk(u, "from-db", env)).toBe(true);
    expect(passwordOk(u, "asi-pass", env)).toBe(false);
  });
  it("works for a user that only exists in the DB", () =>
    expect(passwordOk({ username: "ben", passwordHash: hashPassword("goal10") }, "goal10", {})).toBe(true));
  it("never accepts an empty password", () =>
    expect(passwordOk({ username: "ben", passwordHash: hashPassword("") }, "", {})).toBe(false));
});

describe("userForMcpKey", () => {
  const list = [{ id: 1, username: "liran" }, { id: 2, username: "asi" }, { id: 3, username: "short" }];
  it("maps each secret to its own user", () => {
    expect(userForMcpKey(env.MCP_SECRET, list, env)?.id).toBe(1);
    expect(userForMcpKey(env.MCP_SECRET_ASI, list, env)?.id).toBe(2);
  });
  it("returns undefined for an unknown key", () => expect(userForMcpKey("x".repeat(32), list, env)).toBeUndefined());
  it("ignores secrets shorter than 24 chars", () => expect(userForMcpKey("too-short", list, env)).toBeUndefined());

  it("finds a generated key by its hash", () => {
    const key = newMcpKey();
    const withKey = [...list, { id: 4, username: "ben", mcpKeyHash: hashMcpKey(key) }];
    expect(userForMcpKey(key, withKey, env)?.id).toBe(4);
    expect(userForMcpKey(newMcpKey(), withKey, env)).toBeUndefined();
  });
  it("a generated key replaces the user's env secret", () => {
    const rows = [{ id: 2, username: "asi", mcpKeyHash: hashMcpKey(newMcpKey()) }];
    expect(userForMcpKey(env.MCP_SECRET_ASI, rows, env)).toBeUndefined();
  });
});

describe("MCP keys", () => {
  it("are long enough for the URL check and unique", () => {
    const a = newMcpKey();
    expect(a.length).toBeGreaterThanOrEqual(24);
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(newMcpKey()).not.toBe(a);
  });
  it("hash deterministically", () => expect(hashMcpKey("abc")).toBe(hashMcpKey("abc")));
});

describe("validateNewUser", () => {
  const ok = { username: " Ben ", name: " בן ", password: "goal10", guardianId: 1 };
  it("normalizes valid input", () =>
    expect(validateNewUser(ok, ["liran"])).toEqual({ value: { username: "ben", name: "בן", password: "goal10", guardianId: 1 } }));
  it("rejects a taken username", () => expect(validateNewUser(ok, ["ben"])).toHaveProperty("error"));
  it("rejects bad usernames", () => {
    for (const username of ["b", "בן", "a-b", "x".repeat(21)]) expect(validateNewUser({ ...ok, username }, [])).toHaveProperty("error");
  });
  it("requires a name and a 6+ char password", () => {
    expect(validateNewUser({ ...ok, name: " " }, [])).toHaveProperty("error");
    expect(validateNewUser({ ...ok, password: "12345" }, [])).toHaveProperty("error");
  });
  it("defaults guardianId to null", () =>
    expect(validateNewUser({ username: "zz", name: "Z", password: "123456" }, [])).toMatchObject({ value: { guardianId: null } }));
  it("validatePassword", () => {
    expect(validatePassword("123456")).toBeNull();
    expect(validatePassword("")).not.toBeNull();
  });
});

describe("userForSecret (watch)", () => {
  const list = [{ id: 1, username: "liran" }, { id: 2, username: "asi" }];
  const wenv = { ...env, WATCH_SECRET_LIRAN: "liran-watch-secret-0123456789", WATCH_SECRET_ASI: "asi-watch-secret-0123456789xx" };
  it("maps each watch token to its own user", () => {
    expect(userForSecret("WATCH_SECRET", wenv.WATCH_SECRET_LIRAN, list, wenv)?.id).toBe(1);
    expect(userForSecret("WATCH_SECRET", wenv.WATCH_SECRET_ASI, list, wenv)?.id).toBe(2);
  });
  it("does not accept an MCP secret as a watch token", () =>
    expect(userForSecret("WATCH_SECRET", env.MCP_SECRET_ASI, list, wenv)).toBeUndefined());
  it("has no legacy fallback for watch tokens", () =>
    expect(userForSecret("WATCH_SECRET", "x".repeat(30), list, { WATCH_SECRET: "x".repeat(30) })).toBeUndefined());
  it("rejects an empty token", () => expect(userForSecret("WATCH_SECRET", "", list, wenv)).toBeUndefined());
  it("works for a user added from the admin page", () => {
    const withBen = [...list, { id: 4, username: "ben", mcpKeyHash: hashMcpKey(newMcpKey()) }];
    const benEnv = { ...wenv, WATCH_SECRET_BEN: "ben-watch-secret-0123456789xx" };
    expect(userForSecret("WATCH_SECRET", benEnv.WATCH_SECRET_BEN, withBen, benEnv)?.id).toBe(4);
  });
});

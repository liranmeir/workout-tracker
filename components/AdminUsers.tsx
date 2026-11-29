"use client";

import { useActionState, useState, useTransition } from "react";
import { adminCreateUser, adminRegenerateMcp, adminSetGuardian, adminSetPassword } from "@/lib/actions";
import type { UserRow } from "@/lib/admin";
import { mcpUrl } from "@/lib/labels";

type State = { error?: string; ok?: string } | null;

function Status({ state }: { state: State }) {
  if (state?.error) return <p className="error" role="alert">{state.error}</p>;
  if (state?.ok) return <p className="ok" role="status">{state.ok}</p>;
  return null;
}

function GuardianSelect({ users, self, value, name = "guardianId" }: { users: UserRow[]; self?: number; value?: number | null; name?: string }) {
  return (
    <select name={name} defaultValue={value ?? ""}>
      <option value="">אין</option>
      {users.filter((u) => u.id !== self).map((u) => (
        <option key={u.id} value={u.id}>{u.name}</option>
      ))}
    </select>
  );
}

function UserCard({ u, users }: { u: UserRow; users: UserRow[] }) {
  const [pwState, pwAction, pwPending] = useActionState(adminSetPassword, null);
  const [gState, gAction, gPending] = useActionState(adminSetGuardian, null);
  const [key, setKey] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const guardian = users.find((g) => g.id === u.guardianId);

  return (
    <div className="card">
      <div className="u-head">
        <h2>{u.name}</h2>
        <span className="meta" dir="ltr">{u.username}</span>
      </div>
      <div className="u-flags">
        {u.isAdmin && <span className="chip">מנהל</span>}
        {guardian && <span className="chip soft">של {guardian.name}</span>}
        <span className="chip soft">{u.hasPassword ? "יש סיסמה" : "בלי סיסמה"}</span>
        <span className="chip soft">{u.hasMcp ? "MCP מחובר" : "בלי MCP"}</span>
      </div>

      <div className="u-forms">
        <form action={pwAction} className="inline-form">
          <input type="hidden" name="userId" value={u.id} />
          <label className="f">
            סיסמה חדשה
            <input name="password" type="password" autoComplete="new-password" minLength={6} required />
          </label>
          <button className="btn" disabled={pwPending}>{pwPending ? "שומר…" : "עדכון"}</button>
        </form>
        <Status state={pwState} />

        <form action={gAction} className="inline-form">
          <input type="hidden" name="userId" value={u.id} />
          <label className="f">
            אפוטרופוס
            <GuardianSelect users={users} self={u.id} value={u.guardianId} />
          </label>
          <button className="btn" disabled={gPending}>שמירה</button>
        </form>
        <Status state={gState} />

        <div className="inline-form">
          <button
            type="button"
            className="btn"
            disabled={pending}
            onClick={() => {
              if (u.hasMcp && !confirm("הקישור הקודם יפסיק לעבוד. ליצור קישור חדש?")) return;
              start(async () => setKey(await adminRegenerateMcp(u.id)));
            }}
          >
            {u.hasMcp ? "קישור MCP חדש" : "יצירת קישור MCP"}
          </button>
        </div>
        {key && (
          <div className="mcp-url">
            <strong>הקישור מוצג פעם אחת בלבד. העתק אותו עכשיו:</strong>
            <code>{mcpUrl(window.location.origin, key)}</code>
            <button type="button" className="btn small" onClick={() => navigator.clipboard?.writeText(mcpUrl(window.location.origin, key))}>
              העתקה
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AdminUsers({ users, loginId }: { users: UserRow[]; loginId: number }) {
  const [state, action, pending] = useActionState(adminCreateUser, null);
  return (
    <>
      {users.map((u) => (
        <UserCard key={u.id} u={u} users={users} />
      ))}

      <form action={action} className="card stack" key={users.length}>
        <h2 style={{ margin: 0, fontSize: 20 }}>משתמש חדש</h2>
        <div className="grid2e">
          <label className="f">
            שם משתמש
            <input name="username" dir="ltr" autoCapitalize="none" autoCorrect="off" spellCheck={false} required />
          </label>
          <label className="f">
            שם תצוגה
            <input name="name" required />
          </label>
        </div>
        <label className="f">
          סיסמה
          <input name="password" type="password" autoComplete="new-password" minLength={6} required />
        </label>
        <label className="f">
          אפוטרופוס (יכול לעבור לפרופיל)
          <select name="guardianId" defaultValue="">
            <option value="">אין</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>{u.name}{u.id === loginId ? " (אני)" : ""}</option>
            ))}
          </select>
        </label>
        <Status state={state} />
        <button className="btn primary" disabled={pending}>{pending ? "יוצר…" : "יצירת משתמש"}</button>
      </form>
    </>
  );
}

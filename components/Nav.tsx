"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { logoutAction } from "@/lib/actions";

export default function Nav({ isAdmin = false }: { isAdmin?: boolean }) {
  const path = usePathname();
  const cur = (p: string) => (p === "/" ? path === "/" : path.startsWith(p)) ? "page" : undefined;
  return (
    <nav className="nav">
      <Link href="/" className="brand">יומן אימונים</Link>
      <Link href="/" className="tab" aria-current={cur("/")}>
        <span aria-hidden>🏋️</span> אימונים
      </Link>
      <Link href="/history" className="tab" aria-current={cur("/history")}>
        <span aria-hidden>📅</span> היסטוריה
      </Link>
      <Link href="/exercises" className="tab" aria-current={cur("/exercises")} aria-label="ספריית תרגילים">
        <span aria-hidden>📚</span><span className="tab-text"> תרגילים</span>
      </Link>
      {isAdmin && (
        <Link href="/admin" className="tab" aria-current={cur("/admin")} aria-label="ניהול משתמשים">
          <span aria-hidden>👥</span><span className="tab-text"> ניהול</span>
        </Link>
      )}
      <form action={logoutAction}>
        <button className="tab out" aria-label="התנתקות">יציאה</button>
      </form>
    </nav>
  );
}

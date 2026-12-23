import { requireAdmin } from "@/lib/auth";
import { listUsers } from "@/lib/admin";
import AdminUsers from "@/components/AdminUsers";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const loginId = await requireAdmin();
  const list = await listUsers();
  return (
    <main className="page">
      <h1 className="page-title">ניהול משתמשים</h1>
      <p className="sub">לכל משתמש תוכנית והיסטוריה משלו. אפוטרופוס יכול לעבור לפרופיל של הילד בלי סיסמה.</p>
      <AdminUsers users={list} loginId={loginId} />
    </main>
  );
}

import Nav from "@/components/Nav";
import ProfileSwitcher from "@/components/ProfileSwitcher";
import { requireLogin, requireUser } from "@/lib/auth";
import { profilesFor } from "@/lib/admin";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const loginId = await requireLogin();
  const actingId = await requireUser();
  const { isAdmin, profiles } = await profilesFor(loginId);
  return (
    <>
      <Nav isAdmin={isAdmin} />
      {profiles.length > 1 && <ProfileSwitcher profiles={profiles} actingId={actingId} />}
      {children}
    </>
  );
}

"use client";

import { useTransition } from "react";
import { switchProfileAction } from "@/lib/actions";

export default function ProfileSwitcher({ profiles, actingId }: { profiles: { id: number; name: string }[]; actingId: number }) {
  const [pending, start] = useTransition();
  return (
    <div className="profiles" role="group" aria-label="החלפת פרופיל">
      <span className="profiles-label">פרופיל</span>
      {profiles.map((p) => (
        <button
          key={p.id}
          type="button"
          className="pchip"
          aria-pressed={p.id === actingId}
          disabled={pending}
          onClick={() => p.id !== actingId && start(() => switchProfileAction(p.id))}
        >
          {p.name}
        </button>
      ))}
    </div>
  );
}

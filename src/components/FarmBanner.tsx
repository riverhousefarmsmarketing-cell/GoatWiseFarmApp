'use client';

import Link from 'next/link';
import { Home, UserPlus } from 'lucide-react';
import { useActiveFarm } from '@/hooks/useFarm';

/**
 * Shows a helper which farm they're working in, and surfaces any pending farm
 * invites. Renders nothing for an ordinary owner with no links. Mounted in the
 * dashboard layout.
 */
export function FarmBanner() {
  const { active, pending } = useActiveFarm();

  if (!active && pending.length === 0) return null;

  return (
    <div className="space-y-2 px-4 pt-3">
      {pending.length > 0 && (
        <Link
          href="/dashboard/helpers"
          className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100"
        >
          <UserPlus className="h-4 w-4 flex-shrink-0" />
          <span>
            You have {pending.length} farm {pending.length === 1 ? 'invite' : 'invites'} — tap to review.
          </span>
        </Link>
      )}
      {active && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-900">
          <Home className="h-4 w-4 flex-shrink-0" />
          <span className="min-w-0 truncate">
            Working in <strong>{active.owner_email}</strong>'s farm
          </span>
          <Link href="/dashboard/helpers" className="ml-auto flex-shrink-0 text-xs underline">
            Manage
          </Link>
        </div>
      )}
    </div>
  );
}

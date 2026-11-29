'use client';

import { useState } from 'react';
import { Card, Button, Input, Badge, LoadingSpinner, ErrorState, EmptyState } from '@/components/ui';
import { useToast } from '@/components/ToastProvider';
import {
  useFarmHelpers,
  useMyFarmLinks,
  useAddHelper,
  useRemoveHelper,
  useAcceptInvite,
  useLeaveFarm,
} from '@/hooks/useFarm';
import { UserPlus, Users, Trash2, Check, X, Home } from 'lucide-react';

// Human-readable messages for the add_farm_helper RPC status codes.
const ADD_MESSAGES: Record<string, { ok: boolean; text: (email: string) => string }> = {
  invited: { ok: true, text: (e) => `Invite sent to ${e}. They'll see it when they sign in.` },
  already_invited: { ok: false, text: (e) => `${e} already has a pending invite.` },
  already_active: { ok: false, text: (e) => `${e} is already a helper on your farm.` },
  no_account: {
    ok: false,
    text: (e) => `No GoatWise account found for ${e}. Ask them to sign up first, then invite them.`,
  },
  self: { ok: false, text: () => `That's your own account.` },
};

export default function HelpersPage() {
  const toast = useToast();
  const [email, setEmail] = useState('');

  const helpers = useFarmHelpers();
  const myLinks = useMyFarmLinks();
  const addHelper = useAddHelper();
  const removeHelper = useRemoveHelper();
  const acceptInvite = useAcceptInvite();
  const leaveFarm = useLeaveFarm();

  const pendingInvites = (myLinks.data ?? []).filter((l) => l.status === 'pending');
  const activeFarms = (myLinks.data ?? []).filter((l) => l.status === 'active');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const addr = email.trim();
    if (!addr) {
      toast.error('Enter an email address.');
      return;
    }
    try {
      const status = await addHelper.mutateAsync(addr);
      const msg = ADD_MESSAGES[status];
      if (msg?.ok) {
        toast.success(msg.text(addr));
        setEmail('');
      } else {
        toast.error(msg ? msg.text(addr) : 'Could not send the invite.');
      }
    } catch (err: any) {
      toast.error(`Could not send the invite: ${err?.message || 'please try again.'}`);
    }
  };

  const handleRemove = async (memberId: string, label: string) => {
    if (!(await toast.confirm({
      message: `Remove ${label} from your farm? They'll lose access to your herd.`,
      confirmText: 'Remove',
      destructive: true,
    }))) return;
    try {
      await removeHelper.mutateAsync(memberId);
      toast.success(`${label} removed.`);
    } catch (err: any) {
      toast.error(`Could not remove the helper: ${err?.message || 'please try again.'}`);
    }
  };

  const handleAccept = async (ownerId: string, ownerEmail: string) => {
    try {
      const status = await acceptInvite.mutateAsync(ownerId);
      if (status === 'accepted') {
        toast.success(`You're now helping with ${ownerEmail}'s farm.`);
      } else if (status === 'already_in_a_farm') {
        toast.error(`You're already active in another farm. Leave it first to join this one.`);
      } else {
        toast.error('That invite is no longer available.');
      }
    } catch (err: any) {
      toast.error(`Could not accept the invite: ${err?.message || 'please try again.'}`);
    }
  };

  const handleLeave = async (ownerId: string, ownerEmail: string, decline: boolean) => {
    if (!(await toast.confirm({
      message: decline
        ? `Decline the invite from ${ownerEmail}?`
        : `Leave ${ownerEmail}'s farm? You'll no longer see their herd.`,
      confirmText: decline ? 'Decline' : 'Leave',
      destructive: true,
    }))) return;
    try {
      await leaveFarm.mutateAsync(ownerId);
      toast.success(decline ? 'Invite declined.' : `You've left ${ownerEmail}'s farm.`);
    } catch (err: any) {
      toast.error(`Could not update: ${err?.message || 'please try again.'}`);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-4">
      <div>
        <h1 className="text-2xl font-bold text-[#384E42]">Farm Helpers</h1>
        <p className="mt-1 text-sm text-[#6A7E70]">
          Invite family or helpers to work on your herd. They sign in with their own account and
          can view and record everything on your farm — your settings and notifications stay your own.
        </p>
      </div>

      {/* Invites addressed to me */}
      {pendingInvites.length > 0 && (
        <Card>
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold text-[#384E42]">
            <UserPlus className="h-5 w-5" /> Invitations for you
          </h2>
          <ul className="space-y-3">
            {pendingInvites.map((inv) => (
              <li key={inv.owner_id} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate text-sm text-[#384E42]">
                  <strong>{inv.owner_email}</strong> invited you to help with their farm.
                </span>
                <div className="flex flex-shrink-0 gap-2">
                  <Button
                    size="sm"
                    leftIcon={<Check className="h-4 w-4" />}
                    loading={acceptInvite.isPending}
                    onClick={() => handleAccept(inv.owner_id, inv.owner_email)}
                  >
                    Accept
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleLeave(inv.owner_id, inv.owner_email, true)}
                  >
                    Decline
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Farm I'm actively helping with */}
      {activeFarms.length > 0 && (
        <Card>
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold text-[#384E42]">
            <Home className="h-5 w-5" /> Farm you help with
          </h2>
          <ul className="space-y-3">
            {activeFarms.map((f) => (
              <li key={f.owner_id} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate text-sm text-[#384E42]">
                  You're working in <strong>{f.owner_email}</strong>'s farm.
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleLeave(f.owner_id, f.owner_email, false)}
                >
                  Leave
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* My farm's helpers (owner view) */}
      <Card>
        <h2 className="mb-1 flex items-center gap-2 text-lg font-semibold text-[#384E42]">
          <Users className="h-5 w-5" /> Helpers on your farm
        </h2>
        <p className="mb-4 text-sm text-[#6A7E70]">
          Add a helper by the email on their GoatWise account. They'll get an invite to accept.
        </p>

        <form onSubmit={handleAdd} className="mb-4 flex items-end gap-2">
          <div className="flex-1">
            <Input
              label="Helper's email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              autoComplete="off"
            />
          </div>
          <Button type="submit" loading={addHelper.isPending} leftIcon={<UserPlus className="h-4 w-4" />}>
            Invite
          </Button>
        </form>

        {helpers.isLoading ? (
          <div className="py-6 text-center"><LoadingSpinner /></div>
        ) : helpers.isError ? (
          <ErrorState title="Couldn't load helpers" onRetry={() => helpers.refetch()} />
        ) : (helpers.data?.length ?? 0) === 0 ? (
          <EmptyState
            icon={<Users className="h-8 w-8" />}
            title="No helpers yet"
            description="Invite a family member or helper to work on your herd with you."
          />
        ) : (
          <ul className="divide-y divide-[#EDE9E5]">
            {helpers.data!.map((h) => (
              <li key={h.member_id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#384E42]">{h.email}</p>
                  <Badge variant={h.status === 'active' ? 'default' : 'warning'}>
                    {h.status === 'active' ? 'Active' : 'Invite pending'}
                  </Badge>
                </div>
                <Button
                  size="sm"
                  variant="danger"
                  leftIcon={<Trash2 className="h-4 w-4" />}
                  onClick={() => handleRemove(h.member_id, h.email)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient } from '@/lib/supabase';
import { useAuth } from './useAuth';

// Client hooks for the "Farm Helpers" sharing feature (see migration 024).
//
// - An OWNER invites helpers by email (add_farm_helper), sees them
//   (list_farm_helpers) and can remove them (remove_farm_helper).
// - A HELPER sees the farms they're linked to / invited to (my_farm_links),
//   accepts an invite (accept_farm_invite) or leaves/declines (delete their own
//   farm_members row, which RLS permits).
//
// When a helper has an ACTIVE link, the database redirects their new records
// into the owner's farm automatically, so the rest of the app needs no change.

export interface FarmLink {
  owner_id: string;
  owner_email: string;
  status: 'pending' | 'active';
}

export interface FarmHelper {
  member_id: string;
  email: string;
  status: 'pending' | 'active';
  created_at: string;
}

export const farmKeys = {
  myLinks: ['farm', 'my-links'] as const,
  helpers: ['farm', 'helpers'] as const,
};

/** Farms the current user is a helper of (active) or invited to (pending). */
export function useMyFarmLinks() {
  const { user } = useAuth();
  return useQuery({
    queryKey: farmKeys.myLinks,
    queryFn: async (): Promise<FarmLink[]> => {
      const { data, error } = await getSupabaseClient().rpc('my_farm_links');
      if (error) throw error;
      return (data ?? []) as FarmLink[];
    },
    enabled: !!user,
  });
}

/** Helpers on the current user's own farm (owner view). */
export function useFarmHelpers() {
  const { user } = useAuth();
  return useQuery({
    queryKey: farmKeys.helpers,
    queryFn: async (): Promise<FarmHelper[]> => {
      const { data, error } = await getSupabaseClient().rpc('list_farm_helpers');
      if (error) throw error;
      return (data ?? []) as FarmHelper[];
    },
    enabled: !!user,
  });
}

/** The owner whose farm the current user is actively working in, if any. */
export function useActiveFarm() {
  const links = useMyFarmLinks();
  const active = links.data?.find((l) => l.status === 'active') ?? null;
  const pending = links.data?.filter((l) => l.status === 'pending') ?? [];
  return { active, pending, isLoading: links.isLoading };
}

export function useAddHelper() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (email: string): Promise<string> => {
      const { data, error } = await getSupabaseClient().rpc('add_farm_helper', {
        helper_email: email,
      });
      if (error) throw error;
      return ((data as { status?: string } | null)?.status) ?? 'unknown';
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: farmKeys.helpers }),
  });
}

export function useRemoveHelper() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (memberId: string) => {
      const { error } = await getSupabaseClient().rpc('remove_farm_helper', {
        p_member_id: memberId,
      });
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: farmKeys.helpers }),
  });
}

export function useAcceptInvite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ownerId: string): Promise<string> => {
      const { data, error } = await getSupabaseClient().rpc('accept_farm_invite', {
        p_owner_id: ownerId,
      });
      if (error) throw error;
      return ((data as { status?: string } | null)?.status) ?? 'unknown';
    },
    onSuccess: () => {
      // Accepting changes which farm's data this login sees — refetch everything.
      queryClient.invalidateQueries();
    },
  });
}

/** Leave a farm (active) or decline an invite (pending): delete own link row. */
export function useLeaveFarm() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ownerId: string) => {
      if (!user) throw new Error('Not authenticated');
      const { error } = await getSupabaseClient()
        .from('farm_members')
        .delete()
        .eq('owner_id', ownerId)
        .eq('member_id', user.id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries();
    },
  });
}

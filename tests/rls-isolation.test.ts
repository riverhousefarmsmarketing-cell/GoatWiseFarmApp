/**
 * test-rls-1 — cross-farm data isolation.
 *
 * Proves that one signed-in farm cannot read, modify, delete, or plant rows in
 * another farm's data. This is the assumption every RLS policy in the schema
 * rests on, and until now nothing verified it.
 *
 * Provisions its own throwaway users via the admin API and deletes them
 * afterwards, so there is nothing to set up by hand. Requires:
 *
 *   NEXT_PUBLIC_SUPABASE_URL
 *   NEXT_PUBLIC_SUPABASE_ANON_KEY
 *   SUPABASE_SERVICE_ROLE_KEY   <- CI secret, never committed
 *
 * Skips (rather than fails) when the service role key is absent, so the suite
 * stays green on machines that aren't configured to reach a live project.
 */
import { createClient, SupabaseClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

const configured = Boolean(url && anonKey && serviceKey);
const describeIfConfigured = configured ? describe : describe.skip;

if (!configured) {
  // eslint-disable-next-line no-console
  console.warn(
    '[rls-isolation] skipped — set NEXT_PUBLIC_SUPABASE_URL, ' +
      'NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY to run.'
  );
}

/** A password that satisfies the project's minimum length. */
const PASSWORD = 'rls-test-pw-2b9f41!';

type Farm = {
  userId: string;
  email: string;
  client: SupabaseClient;
};

describeIfConfigured('RLS: cross-farm isolation', () => {
  let admin: SupabaseClient;
  let farmA: Farm;
  let farmB: Farm;
  let animalId: string;

  const createFarm = async (label: string): Promise<Farm> => {
    // Unique per run so parallel or repeated runs never collide.
    const email = `rls-test-${label}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}@example.invalid`;

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error) throw error;

    const client = createClient(url!, anonKey!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: signInError } = await client.auth.signInWithPassword({
      email,
      password: PASSWORD,
    });
    if (signInError) throw signInError;

    return { userId: data.user!.id, email, client };
  };

  beforeAll(async () => {
    admin = createClient(url!, serviceKey!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    farmA = await createFarm('a');
    farmB = await createFarm('b');

    const { data, error } = await (farmA.client.from('animals') as any)
      .insert({
        user_id: farmA.userId,
        name: 'Isolation Probe',
        sex: 'female',
        category: 'milking_female',
        species: 'goat',
      })
      .select()
      .single();

    if (error) throw error;
    animalId = data.id;
  });

  afterAll(async () => {
    // Deleting the auth users cascades to their farm data.
    if (farmA?.userId) await admin.auth.admin.deleteUser(farmA.userId);
    if (farmB?.userId) await admin.auth.admin.deleteUser(farmB.userId);
  });

  it('farm A can read back its own animal', async () => {
    const { data, error } = await farmA.client
      .from('animals')
      .select('id, name')
      .eq('id', animalId);

    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(data![0].name).toBe('Isolation Probe');
  });

  it('farm B cannot see farm A\'s animal in a list query', async () => {
    const { data, error } = await farmB.client.from('animals').select('id');

    expect(error).toBeNull();
    expect(data!.map((row: { id: string }) => row.id)).not.toContain(animalId);
  });

  it('farm B cannot read farm A\'s animal by id', async () => {
    const { data, error } = await farmB.client
      .from('animals')
      .select('id')
      .eq('id', animalId);

    expect(error).toBeNull();
    expect(data).toHaveLength(0);
  });

  it('farm B cannot update farm A\'s animal', async () => {
    const { data } = await (farmB.client.from('animals') as any)
      .update({ name: 'Hijacked' })
      .eq('id', animalId)
      .select();

    // RLS filters the row out rather than erroring — nothing comes back.
    expect(data ?? []).toHaveLength(0);

    const { data: check } = await farmA.client
      .from('animals')
      .select('name')
      .eq('id', animalId)
      .single();
    expect(check!.name).toBe('Isolation Probe');
  });

  it('farm B cannot delete farm A\'s animal', async () => {
    const { data } = await (farmB.client.from('animals') as any)
      .delete()
      .eq('id', animalId)
      .select();

    expect(data ?? []).toHaveLength(0);

    const { data: check } = await farmA.client
      .from('animals')
      .select('id')
      .eq('id', animalId);
    expect(check).toHaveLength(1);
  });

  it('farm B cannot create a row owned by farm A', async () => {
    const { error } = await (farmB.client.from('animals') as any).insert({
      user_id: farmA.userId,
      name: 'Planted',
      sex: 'female',
      category: 'milking_female',
      species: 'goat',
    });

    // The WITH CHECK clause must reject this outright.
    expect(error).not.toBeNull();
  });

  it('farm B sees an empty herd list of its own', async () => {
    const { data, error } = await farmB.client.from('herds').select('id');

    expect(error).toBeNull();
    expect(data).toHaveLength(0);
  });
});

/**
 * Farm sharing ("Farm Helpers", migration 024): a helper the owner invites and
 * who accepts can read/write the owner's herd; a pending (un-accepted) helper
 * and an unrelated stranger cannot; and a helper's own inserts are redirected
 * into the owner's farm. These run in order (invite -> accept -> remove).
 */
describeIfConfigured('RLS: farm sharing (helpers)', () => {
  let admin: SupabaseClient;
  let owner: Farm;
  let helper: Farm;
  let stranger: Farm;
  let sharedAnimalId: string;

  const createFarm = async (label: string): Promise<Farm> => {
    const email = `rls-test-${label}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}@example.invalid`;
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
    });
    if (error) throw error;
    const client = createClient(url!, anonKey!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: signInError } = await client.auth.signInWithPassword({ email, password: PASSWORD });
    if (signInError) throw signInError;
    return { userId: data.user!.id, email, client };
  };

  beforeAll(async () => {
    admin = createClient(url!, serviceKey!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    owner = await createFarm('owner');
    helper = await createFarm('helper');
    stranger = await createFarm('stranger');

    const { data, error } = await (owner.client.from('animals') as any)
      .insert({
        user_id: owner.userId,
        name: 'Shared Goat',
        sex: 'female',
        category: 'milking_female',
        species: 'goat',
      })
      .select()
      .single();
    if (error) throw error;
    sharedAnimalId = data.id;
  });

  afterAll(async () => {
    if (owner?.userId) await admin.auth.admin.deleteUser(owner.userId);
    if (helper?.userId) await admin.auth.admin.deleteUser(helper.userId);
    if (stranger?.userId) await admin.auth.admin.deleteUser(stranger.userId);
  });

  it('a pending (un-accepted) helper cannot see the owner\'s animal', async () => {
    const { data: invite, error: inviteErr } = await owner.client.rpc('add_farm_helper', {
      helper_email: helper.email,
    });
    expect(inviteErr).toBeNull();
    expect((invite as { status: string }).status).toBe('invited');

    const { data } = await helper.client.from('animals').select('id').eq('id', sharedAnimalId);
    expect(data ?? []).toHaveLength(0);
  });

  it('an accepted helper can see the owner\'s animal, and their inserts land in the owner\'s farm', async () => {
    const { data: accept } = await helper.client.rpc('accept_farm_invite', {
      p_owner_id: owner.userId,
    });
    expect((accept as { status: string }).status).toBe('accepted');

    const { data: seen } = await helper.client.from('animals').select('id').eq('id', sharedAnimalId);
    expect(seen).toHaveLength(1);

    const { data: created, error } = await (helper.client.from('animals') as any)
      .insert({
        user_id: helper.userId, // deliberately wrong; the trigger must redirect it
        name: 'Added By Helper',
        sex: 'female',
        category: 'milking_female',
        species: 'goat',
      })
      .select('id, user_id')
      .single();
    expect(error).toBeNull();
    expect(created.user_id).toBe(owner.userId);
  });

  it('a stranger cannot see the shared farm', async () => {
    const { data } = await stranger.client.from('animals').select('id').eq('id', sharedAnimalId);
    expect(data ?? []).toHaveLength(0);
  });

  it('removing a helper revokes their access', async () => {
    const { error } = await owner.client.rpc('remove_farm_helper', { p_member_id: helper.userId });
    expect(error).toBeNull();

    const { data } = await helper.client.from('animals').select('id').eq('id', sharedAnimalId);
    expect(data ?? []).toHaveLength(0);
  });
});

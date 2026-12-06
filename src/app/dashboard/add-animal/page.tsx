'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getSupabaseClient } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { useAnimals } from '@/hooks/useAnimals';
import { useHerds } from '@/hooks/useHerds';
import { useGroups } from '@/hooks/useGroups';
import {
  Card,
  Button,
  Input,
  Select,
} from '@/components/ui';
import {
  ArrowLeft,
  Save,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import { format } from 'date-fns';
import { type Species, getSpeciesConfig } from '@/lib/speciesConfig';
import { isFemale, isIntactMale, categoriesForSex, isCategoryConsistentWithSex, type CanonicalCategory } from '@/lib/animalVocab';
import { BREEDS } from '@/lib/breedData';
import { normalizeMicrochip, findAnimalByMicrochip } from '@/lib/microchip';
import { enqueue } from '@/lib/outbox';
import { useToast } from '@/components/ToastProvider';
import { ColorPicker } from '@/components/ColorPicker';

// ==========================================
// STATIC OPTIONS (species-independent)
// ==========================================

const statusOptions = [
  { value: 'active', label: 'Active' },
  { value: 'sold', label: 'Sold' },
  { value: 'deceased', label: 'Deceased' },
];

const healthStatusOptions = [
  { value: 'healthy', label: 'Healthy' },
  { value: 'under_treatment', label: 'Under Treatment' },
  { value: 'monitoring', label: 'Monitoring' },
  { value: 'critical', label: 'Critical' },
  { value: 'pregnant', label: 'Pregnant' },
];

const polledGeneOptions = [
  { value: 'unknown', label: 'Unknown' },
  { value: 'PP', label: 'PP (Homozygous Polled)' },
  { value: 'Pp', label: 'Pp (Heterozygous Polled)' },
  { value: 'pp', label: 'pp (Horned)' },
];

const geneticRatingOptions = [
  { value: 'unknown', label: 'Unknown' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' },
];

const maternalAbilityOptions = [
  { value: 'unknown', label: 'Unknown' },
  { value: 'excellent', label: 'Excellent' },
  { value: 'good', label: 'Good' },
  { value: 'average', label: 'Average' },
  { value: 'poor', label: 'Poor' },
];

// ==========================================
// COLLAPSIBLE SECTION COMPONENT
// ==========================================

function Section({ 
  title, 
  children, 
  defaultOpen = false 
}: { 
  title: string; 
  children: React.ReactNode; 
  defaultOpen?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);

  return (
    <div className="border rounded-lg overflow-hidden">
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex items-center justify-between p-4 bg-gray-50 hover:bg-gray-100 transition-colors"
      >
        <h3 className="font-semibold text-gray-900">{title}</h3>
        {isOpen ? <ChevronDown className="h-5 w-5" /> : <ChevronRight className="h-5 w-5" />}
      </button>
      {isOpen && (
        <div className="p-4 space-y-4 border-t">
          {children}
        </div>
      )}
    </div>
  );
}

// ==========================================
// MAIN COMPONENT
// ==========================================

export default function AddAnimalPage() {
  const router = useRouter();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const supabase = getSupabaseClient();
  const toast = useToast();

  const { data: herds } = useHerds();
  const { data: groups } = useGroups();
  // Include reference (outside) animals so an external buck/doe can be picked as
  // a sire/dam. allAnimals here feeds only the pedigree pickers below.
  const { data: allAnimals } = useAnimals({ includeReference: true });

  // Species state — drives all terminology, categories, and breed list
  const [species, setSpecies] = useState<Species>('goat');
  const speciesConfig = useMemo(() => getSpeciesConfig(species), [species]);

  // Does and bucks for pedigree selection. Include every status (a sold or
  // deceased parent is still valid lineage) and restrict to the same species as
  // the animal being created (no cross-species parents).
  const does = allAnimals?.filter((a) => isFemale(a) && (a.species || 'goat') === species) || [];
  const bucks = allAnimals?.filter((a) => isIntactMale(a) && (a.species || 'goat') === species) || [];

  const breedOptions = useMemo(() => [
    { value: '', label: 'Select breed...' },
    ...BREEDS[species].map(b => ({ value: b.name, label: b.name })),
    { value: 'Mixed/Grade', label: 'Mixed/Grade' },
    { value: 'Other', label: 'Other' },
  ], [species]);

  const categoryOptions = useMemo(() => [
    { value: 'milking_female', label: speciesConfig.categories.milkingFemale },
    { value: 'dry_female', label: speciesConfig.categories.dryFemale },
    { value: 'bred_female', label: speciesConfig.categories.bredFemale },
    { value: 'young_female', label: speciesConfig.categories.youngFemale },
    { value: 'male', label: speciesConfig.categories.male },
    { value: 'young_male', label: speciesConfig.categories.youngMale },
    { value: 'castrated', label: speciesConfig.categories.castrated },
    { value: 'young', label: speciesConfig.categories.young },
  ], [speciesConfig]);

  const sexOptions = useMemo(() => [
    { value: 'female', label: `${speciesConfig.female} (Female)` },
    { value: 'male', label: `${speciesConfig.male} (Intact Male)` },
    { value: 'castrated', label: `${speciesConfig.castrated} (Castrated Male)` },
  ], [speciesConfig]);

  // Form state - organized by section
  const [form, setForm] = useState({
    // Basic Information
    name: '',
    tag_number: '',
    microchip_id: '',
    tattoo: '',
    breed: '',
    secondary_breed: '',
    sex: 'female',
    category: 'milking_female',
    date_of_birth: '',
    color: '',
    markings: '',
    birth_weight: '',
    weight: '',
    status: 'active',
    health_status: 'healthy',
    // Outside/reference animal — a sire/dam from another herd, kept for pedigree
    // only and excluded from herd counts. The breeding "+ Add outside buck" flow
    // is the usual entry point; this lets you add an outside dam too.
    is_reference: false,

    // Registry Information
    registry_name: '',
    registry_number: '',
    pedigreed: false,
    pedigree_generations: '',

    // Physical Attributes
    polled: false,
    disbudded: false,
    disbudded_date: '',
    castration_date: '',

    // Farm Management
    herd_id: '',
    group_ids: [] as string[],
    born_on_farm: false,
    purchase_date: '',
    purchase_cost: '',
    purchase_source: '',

    // Pedigree
    dam_id: '',
    sire_id: '',

    // Genetics
    polled_gene: 'unknown',
    milk_production_genetics: 'unknown',
    growth_rate_genetics: 'unknown',
    parasite_resistance: 'unknown',
    maternal_ability: 'unknown',
    fertility_rating: 'unknown',

    // Notes
    notes: '',
  });

  // Pre-fill the chip when arriving from the Herd page's "scan chip" box
  // (/dashboard/add-animal?microchip=...). Read window.location rather than
  // useSearchParams so the page needs no Suspense boundary at build time.
  useEffect(() => {
    const chip = new URLSearchParams(window.location.search).get('microchip');
    if (chip) setForm((prev) => ({ ...prev, microchip_id: normalizeMicrochip(chip) }));
  }, []);

  // Create mutation
  const createAnimal = useMutation({
    mutationFn: async (data: Record<string, any>) => {
      // Offline: queue the create and replay it on reconnect instead of losing
      // the entry. A client id doubles as the row's primary key so a retried
      // flush is idempotent.
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const offlineId = crypto.randomUUID();
        const label = typeof data.name === 'string' ? data.name : 'Animal';
        enqueue(user!.id, {
          id: offlineId,
          table: 'animals',
          payload: { ...data, id: offlineId, user_id: user?.id },
          label,
          createdAt: Date.now(),
        });
        // Also queue the intake weight so it isn't lost (mirrors the online path).
        // Group assignments are applied online only; an offline-added animal can
        // be put in groups after it syncs.
        if (!data.is_reference && data.weight != null) {
          const weightId = crypto.randomUUID();
          enqueue(user!.id, {
            id: weightId,
            table: 'weight_records',
            payload: {
              id: weightId,
              user_id: user?.id,
              animal_id: offlineId,
              weight: data.weight,
              weight_unit: 'lbs',
              date: data.date_of_birth || format(new Date(), 'yyyy-MM-dd'),
              notes: 'Intake weight',
            },
            label: `${label} · intake weight`,
            createdAt: Date.now(),
          });
        }
        return { queued: true } as any;
      }

      const { data: result, error } = await supabase
         .from('animals')
         .insert([{ ...data, user_id: user?.id }] as any)
         .select()
         .single();
      if (error) throw error;

      // Seed weight_records so entered weights show up as data points on the
      // Weight/growth page (which reads only weight_records). Best-effort: the
      // animal is already created, so a failure here shouldn't block success.
      // Outside/reference animals aren't tracked, so skip them.
      const created = result as { id?: string } | null;
      if (!data.is_reference && created?.id) {
        const seedRows: any[] = [];
        if (data.birth_weight != null) {
          seedRows.push({
            user_id: user?.id,
            animal_id: created.id,
            weight: data.birth_weight,
            weight_unit: 'lbs',
            date: data.date_of_birth || format(new Date(), 'yyyy-MM-dd'),
            notes: 'Birth weight',
          });
        }
        if (data.weight != null) {
          seedRows.push({
            user_id: user?.id,
            animal_id: created.id,
            weight: data.weight,
            weight_unit: 'lbs',
            date: format(new Date(), 'yyyy-MM-dd'),
            notes: 'Current weight',
          });
        }
        if (seedRows.length) {
          try {
            await (supabase.from('weight_records') as any).insert(seedRows);
          } catch (err) {
            console.error('Could not create weight record(s):', err);
          }
        }
      }

      // Group membership lives in the animal_groups join table -- what the Groups
      // page and herd detail actually read. The animals.group_ids array is read
      // nowhere, so an intake assignment was silently lost; write the join rows.
      if (created?.id && Array.isArray(data.group_ids) && data.group_ids.length > 0) {
        try {
          await (supabase.from('animal_groups') as any).insert(
            data.group_ids.map((group_id: string) => ({
              group_id,
              animal_id: created.id,
              user_id: user?.id,
            }))
          );
        } catch (err) {
          console.error('Could not assign groups:', err);
        }
      }
      return result;
    },
    onSuccess: (data: any) => {
      if (data?.queued) {
        // Saved to the offline outbox; it syncs automatically on reconnect.
        toast.success("Saved offline — this animal will sync automatically when you're back online.");
        router.push('/dashboard/herd');
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['animals'] });
      queryClient.invalidateQueries({ queryKey: ['weight_records'] });
      queryClient.invalidateQueries({ queryKey: ['animal_groups'] });
      toast.success(`${data?.name || 'Animal'} saved ✓`);
      router.push(`/dashboard/herd/${data.id}`);
    },
    onError: (e: any) => {
      toast.error(`Could not save the animal: ${e?.message || 'please try again.'}`);
    },
  });

  const submittingRef = useRef(false);
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Guard against rapid duplicate submits (double-tap, a repeated Enter, or a
    // touch double-fire) each creating an identical animal before the mutation
    // flips to pending and disables the button.
    if (submittingRef.current || createAnimal.isPending) return;
    if (!form.name.trim()) {
      toast.error('Please enter a name for the animal.');
      return;
    }
    // category is NOT NULL with a CHECK constraint, and a sex change can clear it
    // to '' -- submitting that would be rejected by the database. Ask for one.
    if (!form.category) {
      toast.error('Please choose a category.');
      return;
    }

    submittingRef.current = true;

    // A chip identifies exactly one animal. Warn (but allow an override, e.g.
    // re-entering an animal) if another record already carries this number.
    const microchip = normalizeMicrochip(form.microchip_id);
    if (microchip) {
      try {
        const owner = await findAnimalByMicrochip(microchip);
        if (
          owner &&
          !(await toast.confirm({
            title: 'Microchip already in use',
            message: `Microchip ${microchip} is already assigned to ${owner.name}. Save anyway?`,
            confirmText: 'Save anyway',
          }))
        ) {
          submittingRef.current = false;
          return;
        }
      } catch (err) {
        console.error('Could not check for a duplicate microchip:', err);
      }
    }

    const animalData = {
      // Basic
      name: form.name.trim(),
      species,
      tag_number: form.tag_number || null,
      microchip_id: microchip || null,
      tattoo: form.tattoo || null,
      breed: form.breed || null,
      secondary_breed: form.secondary_breed || null,
      sex: form.sex,
      category: form.category,
      date_of_birth: form.date_of_birth || null,
      color: form.color || null,
      markings: form.markings || null,
      // Also populate the legacy combined column that some readers (e.g. printed
      // certificates) still use, so a new animal's color isn't blank there.
      color_markings: [form.color.trim(), form.markings.trim()].filter(Boolean).join(' — ') || null,
      birth_weight: form.birth_weight ? parseFloat(form.birth_weight) : null,
      weight: form.weight ? parseFloat(form.weight) : null,
      status: form.status,
      health_status: form.health_status,

      // Registry
      registry_name: form.registry_name || null,
      registry_number: form.registry_number || null,
      pedigreed: form.pedigreed,
      pedigree_generations: form.pedigree_generations ? parseInt(form.pedigree_generations) : null,

      // Physical. Only keep the conditional dates when their condition still
      // holds -- a value entered and then hidden (unchecked Disbudded, switched
      // away from castrated) must not be saved as stale data.
      polled: form.polled,
      disbudded: form.disbudded,
      disbudded_date: form.disbudded ? (form.disbudded_date || null) : null,
      castration_date: (form.sex === 'castrated' || form.category === 'castrated')
        ? (form.castration_date || null)
        : null,

      // Outside/reference animals never belong to a herd or group.
      is_reference: form.is_reference,

      // Farm. Purchase details only apply to animals NOT born on the farm; drop
      // them if that box is (re-)checked so a home-bred animal carries no cost.
      herd_id: form.is_reference ? null : (form.herd_id || null),
      group_ids: (!form.is_reference && form.group_ids.length > 0) ? form.group_ids : null,
      born_on_farm: form.born_on_farm,
      purchase_date: form.born_on_farm ? null : (form.purchase_date || null),
      purchase_cost: form.born_on_farm ? null : (form.purchase_cost ? parseFloat(form.purchase_cost) : null),
      purchase_source: form.born_on_farm ? null : (form.purchase_source || null),

      // Pedigree
      dam_id: form.dam_id || null,
      sire_id: form.sire_id || null,

      // Genetics (stored as JSONB)
      genetic_traits: {
        polled_gene: form.polled_gene,
        milk_production_genetics: form.milk_production_genetics,
        growth_rate_genetics: form.growth_rate_genetics,
        parasite_resistance: form.parasite_resistance,
        maternal_ability: form.maternal_ability,
        fertility_rating: form.fertility_rating,
      },

      notes: form.notes || null,
    };

    // onError surfaces the message; catch here so the rejected promise from the
    // form submit handler doesn't bubble as an unhandled rejection.
    try {
      await createAnimal.mutateAsync(animalData);
    } catch {
      /* handled by the mutation's onError */
    } finally {
      submittingRef.current = false;
    }
  };

  const updateForm = (field: string, value: any) => {
    setForm(prev => ({ ...prev, [field]: value }));
  };

  // Only offer categories consistent with the chosen sex -- so sex and
  // category can never be saved in conflict.
  const visibleCategoryOptions = useMemo(() => {
    const allowed = categoriesForSex(form.sex);
    if (!allowed) return categoryOptions;
    return categoryOptions.filter((o) => allowed.includes(o.value as CanonicalCategory));
  }, [categoryOptions, form.sex]);

  const updateSex = (newSex: string) => {
    setForm(prev => {
      // If the current category still fits the new sex, keep it.
      if (prev.category && isCategoryConsistentWithSex(newSex, prev.category)) {
        return { ...prev, sex: newSex };
      }
      // Otherwise pick the first category valid for this sex, so the form always
      // has a saveable category the user can see and change -- instead of silently
      // blanking it, which used to block Save with no obvious reason.
      const allowed = categoriesForSex(newSex);
      const fallback = allowed && allowed.length > 0 ? allowed[0] : prev.category;
      return { ...prev, sex: newSex, category: fallback };
    });
  };

  const toggleGroupId = (groupId: string) => {
    setForm(prev => ({
      ...prev,
      group_ids: prev.group_ids.includes(groupId)
        ? prev.group_ids.filter(id => id !== groupId)
        : [...prev.group_ids, groupId],
    }));
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back
        </Button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{speciesConfig.addAnimalLabel}</h1>
          <p className="text-gray-500">Complete profile with all details</p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Basic Information - Always Open */}
        <Section title="Basic Information" defaultOpen={true}>
          {/* Species selector — must come first, drives all other options */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Species *"
              options={[
                { value: 'goat', label: '🐐 Goat' },
                { value: 'sheep', label: '🐑 Sheep' },
              ]}
              value={species}
              onChange={(e) => {
                setSpecies(e.target.value as Species);
                // Reset everything the species drives. Clear dam/sire too: the
                // pedigree lists are filtered to the animal's species, so a parent
                // picked before the switch would otherwise stay selected in state
                // and save a cross-species parent.
                setForm((prev) => ({
                  ...prev,
                  sex: 'female',
                  category: 'milking_female',
                  breed: '',
                  dam_id: '',
                  sire_id: '',
                }));
              }}
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Name *"
              value={form.name}
              onChange={(e) => updateForm('name', e.target.value)}
              placeholder="e.g., Daisy"
              required
            />
            <Input
              label="Tag Number"
              value={form.tag_number}
              onChange={(e) => updateForm('tag_number', e.target.value)}
              placeholder="e.g., 001"
            />
          </div>
          <Input
            label="Microchip Number"
            value={form.microchip_id}
            onChange={(e) => updateForm('microchip_id', e.target.value)}
            // Bluetooth scanners in keyboard mode send Enter after the number;
            // don't let that submit a half-filled form.
            onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
            onBlur={(e) => updateForm('microchip_id', normalizeMicrochip(e.target.value))}
            placeholder="Tap here, then scan the chip — or type it"
            hint="Pair your scanner with this device as a keyboard; the number fills in when you scan."
            inputMode="text"
            autoComplete="off"
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Breed"
              options={breedOptions}
              value={form.breed}
              onChange={(e) => updateForm('breed', e.target.value)}
            />
            <Input
              label="Secondary Breed"
              value={form.secondary_breed}
              onChange={(e) => updateForm('secondary_breed', e.target.value)}
              placeholder="If crossbred"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Select
              label="Sex"
              options={sexOptions}
              value={form.sex}
              onChange={(e) => updateSex(e.target.value)}
            />
            <Select
              label="Category"
              options={visibleCategoryOptions}
              value={form.category}
              onChange={(e) => updateForm('category', e.target.value)}
            />
            <Input
              label="Date of Birth"
              type="date"
              max={format(new Date(), 'yyyy-MM-dd')}
              value={form.date_of_birth}
              onChange={(e) => updateForm('date_of_birth', e.target.value)}
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <ColorPicker
              value={form.color}
              onChange={(v) => updateForm('color', v)}
            />
            <Input
              label="Markings"
              value={form.markings}
              onChange={(e) => updateForm('markings', e.target.value)}
              placeholder="e.g., Star on forehead"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Birth weight (lb)"
              type="number"
              min="0"
              step="0.1"
              value={form.birth_weight}
              onChange={(e) => updateForm('birth_weight', e.target.value)}
              placeholder="Weight at birth"
            />
            <Input
              label="Current weight (lb)"
              type="number"
              min="0"
              step="0.1"
              value={form.weight}
              onChange={(e) => updateForm('weight', e.target.value)}
              placeholder="Most recent weight"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Status"
              options={statusOptions}
              value={form.status}
              onChange={(e) => updateForm('status', e.target.value)}
            />
            <Select
              label="Health Status"
              options={healthStatusOptions}
              value={form.health_status}
              onChange={(e) => updateForm('health_status', e.target.value)}
            />
          </div>
        </Section>

        {/* Identification & Registry */}
        <Section title="Identification & Registry">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Tattoo"
              value={form.tattoo}
              onChange={(e) => updateForm('tattoo', e.target.value)}
              placeholder="e.g., L ear: ABC, R ear: 123"
            />
            <Input
              label="Registry Name"
              value={form.registry_name}
              onChange={(e) => updateForm('registry_name', e.target.value)}
              placeholder="e.g., ADGA, AGS"
            />
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Input
              label="Registry Number"
              value={form.registry_number}
              onChange={(e) => updateForm('registry_number', e.target.value)}
            />
            <Input
              label="Pedigree Generations"
              type="number"
              value={form.pedigree_generations}
              onChange={(e) => updateForm('pedigree_generations', e.target.value)}
              placeholder="e.g., 3"
            />
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.pedigreed}
                onChange={(e) => updateForm('pedigreed', e.target.checked)}
                className="rounded border-gray-300"
              />
              <span className="text-sm">Registered/Pedigreed</span>
            </label>
          </div>
          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_reference}
                onChange={(e) => updateForm('is_reference', e.target.checked)}
                className="mt-0.5 rounded border-gray-300"
              />
              <span className="text-sm text-amber-900">
                <span className="font-medium">Outside animal (not part of my herd)</span>
                <span className="block text-amber-700">
                  A sire/dam from another herd — selectable as a parent and shown on pedigree,
                  but kept out of your herd counts, milk, health, and reports.
                </span>
              </span>
            </label>
          </div>
        </Section>

        {/* Physical Attributes */}
        <Section title="Physical Attributes">
          <div className="space-y-4">
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.polled}
                  onChange={(e) => updateForm('polled', e.target.checked)}
                  className="rounded border-gray-300"
                />
                <span className="text-sm">Naturally Polled (hornless)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.disbudded}
                  onChange={(e) => updateForm('disbudded', e.target.checked)}
                  className="rounded border-gray-300"
                />
                <span className="text-sm">Disbudded</span>
              </label>
            </div>
            {form.disbudded && (
              <Input
                label="Disbudding Date"
                type="date"
                max={format(new Date(), 'yyyy-MM-dd')}
                value={form.disbudded_date}
                onChange={(e) => updateForm('disbudded_date', e.target.value)}
              />
            )}
            {(form.sex === 'castrated' || form.category === 'castrated') && (
              <Input
                label="Castration Date"
                type="date"
                max={format(new Date(), 'yyyy-MM-dd')}
                value={form.castration_date}
                onChange={(e) => updateForm('castration_date', e.target.value)}
              />
            )}
          </div>
        </Section>

        {/* Farm Management */}
        <Section title="Farm Management">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Assign to Herd"
              options={[
                { value: '', label: 'No herd assigned' },
                ...(herds?.map(h => ({ value: h.id, label: h.name })) || []),
              ]}
              value={form.herd_id}
              onChange={(e) => updateForm('herd_id', e.target.value)}
            />
            <div>
              <label className="flex items-center gap-2 cursor-pointer mt-8">
                <input
                  type="checkbox"
                  checked={form.born_on_farm}
                  onChange={(e) => updateForm('born_on_farm', e.target.checked)}
                  className="rounded border-gray-300"
                />
                <span className="text-sm">Born on this farm</span>
              </label>
            </div>
          </div>

          {/* Groups */}
          {groups && groups.length > 0 && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Assign to Groups</label>
              <div className="flex flex-wrap gap-2">
                {groups.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => toggleGroupId(group.id)}
                    className={`px-3 py-1.5 rounded-full text-sm border transition-colors ${
                      form.group_ids.includes(group.id)
                        ? 'border-transparent text-white'
                        : 'border-gray-300 bg-white'
                    }`}
                    style={{
                      backgroundColor: form.group_ids.includes(group.id) ? (group.color ?? undefined) : undefined,
                    }}
                  >
                    {group.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {!form.born_on_farm && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Input
                label="Purchase Date"
                type="date"
                max={format(new Date(), 'yyyy-MM-dd')}
                value={form.purchase_date}
                onChange={(e) => updateForm('purchase_date', e.target.value)}
              />
              <Input
                label="Purchase Cost ($)"
                type="number"
                min="0"
                step="0.01"
                value={form.purchase_cost}
                onChange={(e) => updateForm('purchase_cost', e.target.value)}
              />
              <Input
                label="Purchase Source"
                value={form.purchase_source}
                onChange={(e) => updateForm('purchase_source', e.target.value)}
                placeholder="Farm name or breeder"
              />
            </div>
          )}
        </Section>

        {/* Pedigree */}
        <Section title="Pedigree">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Dam (Mother)"
              options={[
                { value: '', label: 'Unknown / Not in system' },
                ...does.map(d => ({ value: d.id, label: d.is_reference ? `${d.name} (outside)` : d.name })),
              ]}
              value={form.dam_id}
              onChange={(e) => updateForm('dam_id', e.target.value)}
            />
            <Select
              label="Sire (Father)"
              options={[
                { value: '', label: 'Unknown / Not in system' },
                ...bucks.map(b => ({ value: b.id, label: b.is_reference ? `${b.name} (outside)` : b.name })),
              ]}
              value={form.sire_id}
              onChange={(e) => updateForm('sire_id', e.target.value)}
            />
          </div>
        </Section>

        {/* Genetics */}
        <Section title="Genetic Traits">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Select
              label="Polled Gene Status"
              options={polledGeneOptions}
              value={form.polled_gene}
              onChange={(e) => updateForm('polled_gene', e.target.value)}
            />
            <Select
              label="Milk Production Genetics"
              options={geneticRatingOptions}
              value={form.milk_production_genetics}
              onChange={(e) => updateForm('milk_production_genetics', e.target.value)}
            />
            <Select
              label="Growth Rate Genetics"
              options={geneticRatingOptions}
              value={form.growth_rate_genetics}
              onChange={(e) => updateForm('growth_rate_genetics', e.target.value)}
            />
            <Select
              label="Parasite Resistance"
              options={geneticRatingOptions}
              value={form.parasite_resistance}
              onChange={(e) => updateForm('parasite_resistance', e.target.value)}
            />
            <Select
              label="Maternal Ability"
              options={maternalAbilityOptions}
              value={form.maternal_ability}
              onChange={(e) => updateForm('maternal_ability', e.target.value)}
            />
            <Select
              label="Fertility Rating"
              options={geneticRatingOptions}
              value={form.fertility_rating}
              onChange={(e) => updateForm('fertility_rating', e.target.value)}
            />
          </div>
        </Section>

        {/* Notes */}
        <Section title="Notes" defaultOpen={true}>
          <textarea
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm min-h-[100px]"
            value={form.notes}
            onChange={(e) => updateForm('notes', e.target.value)}
            placeholder="Any additional notes about this animal..."
          />
        </Section>

        {/* Submit Button */}
        <div className="flex justify-end gap-4 pt-4">
          <Button variant="ghost" type="button" onClick={() => router.back()}>
            Cancel
          </Button>
          <Button type="submit" loading={createAnimal.isPending}>
            <Save className="h-4 w-4 mr-2" />
            Save Animal
          </Button>
        </div>
      </form>
    </div>
  );
}

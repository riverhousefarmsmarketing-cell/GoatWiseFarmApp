'use client';

import { useState, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getSupabaseClient } from '@/lib/supabase';
import { withSignedPhotoUrls } from '@/lib/photoUrls';
import { useAnimals, useAnimalStats, useCreateAnimal, useDeleteAnimal, useUpdateAnimal } from '@/hooks/useAnimals';
import { Card, Button, Input, Select, Badge, Modal, EmptyState, ErrorState, LoadingSpinner } from '@/components/ui';
import { formatDate, calculateAge, getStatusColor, getCategoryDisplay } from '@/lib/utils';
import { categoryIs, categoriesForSex, isCategoryConsistentWithSex, type CanonicalCategory } from '@/lib/animalVocab';
import { Plus, Search, Filter, Users, MoreVertical, Edit, Trash2, ScanLine, CheckCircle2 } from 'lucide-react';
import { normalizeMicrochip, lookupAnimalByChip } from '@/lib/microchip';
import Link from 'next/link';
import { type Species, getSpeciesConfig } from '@/lib/speciesConfig';
import { BREEDS } from '@/lib/breedData';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ToastProvider';

const statusOptions = [
  { value: 'all', label: 'All Status' },
  { value: 'active', label: 'Active' },
  { value: 'sold', label: 'Sold' },
  { value: 'deceased', label: 'Deceased' },
  { value: 'culled', label: 'Culled' },
];

export default function HerdPage() {
  const router = useRouter();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [speciesFilter, setSpeciesFilter] = useState<'all' | Species>('all');
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState('active');
  const [verifiedFilter, setVerifiedFilter] = useState<'all' | 'verified' | 'unverified'>('all');
  const [showAddModal, setShowAddModal] = useState(false);
  // Scan-to-find: a Bluetooth scanner paired as a keyboard types the chip
  // number into this box and presses Enter.
  const [scanValue, setScanValue] = useState('');
  const [scanLookingUp, setScanLookingUp] = useState(false);
  const [scanNotFound, setScanNotFound] = useState<string | null>(null);
  const [scanAmbiguous, setScanAmbiguous] = useState<string | null>(null);

  const handleScan = async () => {
    const chip = normalizeMicrochip(scanValue);
    if (!chip) return;
    setScanLookingUp(true);
    setScanNotFound(null);
    setScanAmbiguous(null);
    try {
      // Accepts a full scan or just the last few digits (see lookupAnimalByChip).
      const { match, ambiguous } = await lookupAnimalByChip(chip);
      if (match) {
        router.push(`/dashboard/herd/${match.id}`);
        return;
      }
      if (ambiguous) {
        setScanAmbiguous(chip);
      } else {
        setScanNotFound(chip);
      }
    } catch (e: any) {
      toast.error(`Could not look up the microchip: ${e?.message || 'please try again.'}`);
    } finally {
      setScanLookingUp(false);
      setScanValue('');
    }
  };
  const [newAnimal, setNewAnimal] = useState({
    name: '',
    breed: '',
    sex: 'female' as const,
    category: 'milking_female' as const,
    date_of_birth: '',
  });

  const activeSpecies: Species = speciesFilter === 'all' ? 'goat' : speciesFilter;
  const speciesConfig = getSpeciesConfig(activeSpecies);

  const pageTitle = speciesFilter === 'all'
    ? 'Herd & Flock'
    : speciesFilter === 'goat'
    ? 'Herd'
    : 'Flock';

  const categoryOptions = [
    { value: 'all', label: 'All Categories' },
    { value: 'milking_female', label: speciesConfig.categories.milkingFemale },
    { value: 'dry_female', label: speciesConfig.categories.dryFemale },
    { value: 'bred_female', label: speciesConfig.categories.bredFemale },
    { value: 'young_female', label: speciesConfig.categories.youngFemale },
    { value: 'male', label: speciesConfig.categories.male },
    { value: 'young_male', label: speciesConfig.categories.youngMale },
    { value: 'castrated', label: speciesConfig.categories.castrated },
    { value: 'young', label: speciesConfig.categories.young },
  ];

  const sexOptions = [
    { value: 'female', label: speciesConfig.female },
    { value: 'male', label: speciesConfig.male },
    { value: 'castrated', label: speciesConfig.castrated },
  ];

  const breedOptions = useMemo(() => [
    { value: '', label: 'Select breed...' },
    ...BREEDS[activeSpecies].map((b: any) => ({ value: b.name, label: b.name })),
    { value: 'Mixed/Grade', label: 'Mixed/Grade' },
    { value: 'Other', label: 'Other' },
  ], [activeSpecies]);

  const newCategoryOptions = categoryOptions.filter(c => c.value !== 'all');

  const { data: animals, isLoading, isError, refetch } = useAnimals({ search, category, status });
  const { data: stats } = useAnimalStats();

  // One representative (earliest) photo per animal, as a signed-URL thumbnail map
  // keyed by animal id, for the list rows. Private bucket, so URLs are signed.
  const { data: thumbs } = useQuery({
    queryKey: ['herd-thumbnails'],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase
        .from('photos')
        .select('animal_id, filename, created_at')
        .order('created_at', { ascending: true });
      if (error) throw error;
      const firstByAnimal = new Map<string, { animal_id: string; filename: string | null }>();
      for (const row of (data ?? []) as any[]) {
        if (row.animal_id && !firstByAnimal.has(row.animal_id)) firstByAnimal.set(row.animal_id, row);
      }
      const signed = await withSignedPhotoUrls(supabase, Array.from(firstByAnimal.values()));
      const map: Record<string, string> = {};
      for (const r of signed as any[]) if (r.animal_id && r.url) map[r.animal_id] = r.url;
      return map;
    },
  });
  const createAnimal = useCreateAnimal();
  const updateAnimal = useUpdateAnimal();
  const deleteAnimal = useDeleteAnimal();

  const kidsCount = animals?.filter(a =>
    categoryIs(a, 'young_female') || categoryIs(a, 'young_male') || categoryIs(a, 'young')
  ).length || 0;

  // Verified-status filter (for working through bulk-imported, unverified records).
  const visibleAnimals = useMemo(
    () =>
      (animals ?? []).filter((a) =>
        verifiedFilter === 'all'
          ? true
          : verifiedFilter === 'verified'
          ? a.verified
          : !a.verified
      ),
    [animals, verifiedFilter]
  );
  const unverifiedCount = animals?.filter((a) => !a.verified).length || 0;

  const handleSpeciesChange = (val: 'all' | Species) => {
    setSpeciesFilter(val);
    setCategory('all');
    setNewAnimal(prev => ({ ...prev, sex: 'female', category: 'milking_female' }));
  };

  const handleAddAnimal = async () => {
    if (!newAnimal.name) return;
    try {
      await createAnimal.mutateAsync({
        name: newAnimal.name,
        breed: newAnimal.breed || null,
        sex: newAnimal.sex,
        category: newAnimal.category,
        date_of_birth: newAnimal.date_of_birth || null,
        status: 'active',
        species: speciesFilter === 'all' ? 'goat' : speciesFilter,
      });
    } catch (e: any) {
      toast.error(`Could not add the animal: ${e?.message || 'please try again.'}`);
      return;
    }
    setShowAddModal(false);
    setNewAnimal({ name: '', breed: '', sex: 'female', category: 'milking_female', date_of_birth: '' });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{pageTitle}</h1>
          <p className="text-gray-500">{stats?.active || 0} active animals</p>
        </div>
        <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => router.push('/dashboard/add-animal')}>
  Add {speciesFilter === 'all' ? 'Animal' : speciesConfig.label}
</Button>
      </div>

      {/* Species Toggle — prominent, above everything else */}
      <div className="flex gap-2">
        {[
          { value: 'all', label: 'All Animals', emoji: '🐾' },
          { value: 'goat', label: 'Goats (Herd)', emoji: '🐐' },
          { value: 'sheep', label: 'Sheep (Flock)', emoji: '🐑' },
        ].map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => handleSpeciesChange(opt.value as 'all' | Species)}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg border text-sm font-medium transition-colors ${
              speciesFilter === opt.value
                ? 'bg-rhf-forest-mid border-rhf-forest-mid text-white'
                : 'bg-white border-gray-300 text-gray-700 hover:border-rhf-forest-mid hover:text-rhf-forest-mid'
            }`}
          >
            <span>{opt.emoji}</span>
            {opt.label}
          </button>
        ))}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <Card padding="sm">
          <p className="text-sm text-gray-500">Active</p>
          <p className="text-2xl font-semibold">{stats?.active || 0}</p>
        </Card>
        <Card padding="sm">
          <p className="text-sm text-gray-500">Milking</p>
          <p className="text-2xl font-semibold">{stats?.milkingDoes || 0}</p>
        </Card>
        <Card padding="sm">
          <p className="text-sm text-gray-500">{speciesFilter === 'sheep' ? 'Rams' : 'Bucks'}</p>
          <p className="text-2xl font-semibold">{stats?.bucks || 0}</p>
        </Card>
        <Card padding="sm">
          <p className="text-sm text-gray-500">{speciesConfig.offspring}</p>
          <p className="text-2xl font-semibold">{(stats?.doelings || 0) + (stats?.bucklings || 0) + (stats?.kids || 0)}</p>
        </Card>
      </div>

      {/* Scan a microchip to jump to the animal */}
      <Card padding="sm">
        <form
          onSubmit={(e) => { e.preventDefault(); handleScan(); }}
          className="flex flex-col sm:flex-row gap-3 sm:items-center"
        >
          <div className="relative flex-1">
            <ScanLine className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
            <input
              type="text"
              aria-label="Scan or enter a microchip number"
              placeholder="Scan microchip, or type the last 6 digits — tap here"
              value={scanValue}
              onChange={(e) => { setScanValue(e.target.value); setScanNotFound(null); setScanAmbiguous(null); }}
              autoComplete="off"
              className="w-full pl-10 pr-4 py-2 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <Button type="submit" variant="secondary" loading={scanLookingUp}>Find</Button>
        </form>
        {scanAmbiguous && (
          <p className="mt-2 text-sm text-gray-600">
            Several animals end in <span className="font-mono">{scanAmbiguous}</span> — type a few more
            digits, or use the search box below.
          </p>
        )}
        {scanNotFound && (
          <p className="mt-2 text-sm text-gray-600">
            No animal has microchip <span className="font-mono">{scanNotFound}</span>.{' '}
            <Link
              href={`/dashboard/add-animal?microchip=${encodeURIComponent(scanNotFound)}`}
              className="font-medium text-rhf-forest-mid underline"
            >
              Add a new animal with this chip
            </Link>{' '}
            or open an existing animal and enter it under Edit.
          </p>
        )}
      </Card>

      {/* Search + Category + Status filters */}
      <Card padding="sm">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="flex-1">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400" />
              <input
                type="text"
                placeholder="Search by name, tag or microchip..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
            </div>
          </div>
          <Select
            options={categoryOptions}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full sm:w-44"
          />
          <Select
            options={statusOptions}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="w-full sm:w-32"
          />
          <Select
            options={[
              { value: 'all', label: 'All records' },
              { value: 'unverified', label: `Unverified${unverifiedCount ? ` (${unverifiedCount})` : ''}` },
              { value: 'verified', label: 'Verified' },
            ]}
            value={verifiedFilter}
            onChange={(e) => setVerifiedFilter(e.target.value as 'all' | 'verified' | 'unverified')}
            className="w-full sm:w-40"
          />
        </div>
      </Card>

      {/* Animal List */}
      <Card padding="none">
        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <LoadingSpinner />
          </div>
        ) : isError ? (
          <ErrorState onRetry={() => refetch()} />
        ) : !visibleAnimals.length ? (
          <EmptyState
            icon={<Users className="h-12 w-12" />}
            title="No animals found"
            description={`Add your first ${speciesFilter === 'all' ? 'animal' : speciesConfig.label.toLowerCase()} to get started`}
            action={
              <Button onClick={() => setShowAddModal(true)}>
                Add {speciesFilter === 'all' ? 'Animal' : speciesConfig.label}
              </Button>
            }
          />
        ) : (
          <div className="divide-y">
            {visibleAnimals.map((animal) => (
              <Link
                key={animal.id}
                href={`/dashboard/herd/${animal.id}`}
                className="flex items-center gap-4 p-4 hover:bg-gray-50 transition-colors"
              >
                <div className="w-12 h-12 rounded-full bg-primary-100 flex items-center justify-center text-primary-700 font-semibold overflow-hidden shrink-0">
                  {thumbs?.[animal.id] ? (
                    <img
                      src={thumbs[animal.id]}
                      alt={animal.name}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    (animal as any).species === 'sheep' ? '🐑' : animal.name[0]
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="font-medium text-gray-900">{animal.name}</p>
                    <Badge className={getStatusColor(animal.status)}>
                      {animal.status}
                    </Badge>
                    {!animal.verified && (
                      <Badge variant="warning">Unverified</Badge>
                    )}
                  </div>
                  <p className="text-sm text-gray-500">
                    {animal.breed || 'Unknown breed'} • {getCategoryDisplay(animal.category, animal.species)}
                   {(animal as any).date_of_birth && ` • ${calculateAge((animal as any).date_of_birth)}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async (e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      try {
                        await updateAnimal.mutateAsync({ id: animal.id, verified: !animal.verified });
                        toast.success(
                          animal.verified
                            ? `${animal.name} set back to unverified.`
                            : `${animal.name} verified ✓`
                        );
                      } catch (err: any) {
                        toast.error(`Could not update: ${err?.message || 'please try again.'}`);
                      }
                    }}
                    aria-label={animal.verified ? `Mark ${animal.name} unverified` : `Verify ${animal.name}`}
                    title={animal.verified ? 'Verified by a person — tap to undo' : 'Tap to verify this is the right animal'}
                    className={
                      animal.verified
                        ? 'flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-green-700 bg-green-50 hover:bg-green-100 whitespace-nowrap'
                        : 'flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-white bg-rhf-forest-mid hover:opacity-90 whitespace-nowrap'
                    }
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    {animal.verified ? 'Verified' : 'Verify'}
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      router.push(`/dashboard/herd/${animal.id}?edit=1`);
                    }}
                    aria-label={`Edit ${animal.name}`}
                    title="Edit this animal"
                    className="p-2 text-gray-500 hover:text-rhf-forest-mid rounded-lg hover:bg-gray-100"
                  >
                    <Edit className="h-4 w-4" />
                  </button>
                  <button
                    onClick={async (e) => {
                      e.preventDefault();
                      if (await toast.confirm({ message: 'Are you sure you want to delete this animal?', confirmText: 'Delete', destructive: true })) {
                        deleteAnimal.mutate(animal.id);
                      }
                    }}
                    className="p-2 text-gray-400 hover:text-red-600 rounded-lg hover:bg-gray-100"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </Link>
            ))}
          </div>
        )}
      </Card>

      {/* Add Animal Modal */}
      <Modal
        open={showAddModal}
        onClose={() => setShowAddModal(false)}
        title={`Add ${speciesFilter === 'all' ? 'Animal' : speciesConfig.label}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setShowAddModal(false)}>Cancel</Button>
            <Button onClick={handleAddAnimal} loading={createAnimal.isPending}>
              Add {speciesFilter === 'all' ? 'Animal' : speciesConfig.label}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Name"
            value={newAnimal.name}
            onChange={(e) => setNewAnimal({ ...newAnimal, name: e.target.value })}
            placeholder="e.g., Daisy"
            required
          />
          <Select
            label="Breed"
            options={breedOptions}
            value={newAnimal.breed}
            onChange={(e) => setNewAnimal({ ...newAnimal, breed: e.target.value })}
          />
          <Select
            label="Sex"
            options={sexOptions}
            value={newAnimal.sex}
            onChange={(e) => {
              const sex = e.target.value;
              setNewAnimal({
                ...newAnimal,
                sex: sex as any,
                // Clear the category if the new sex makes it contradictory.
                category: (isCategoryConsistentWithSex(sex, newAnimal.category) ? newAnimal.category : '') as any,
              });
            }}
          />
          <Select
            label="Category"
            options={newCategoryOptions.filter((c) => {
              const allowed = categoriesForSex(newAnimal.sex);
              return !allowed || allowed.includes(c.value as CanonicalCategory);
            })}
            value={newAnimal.category}
            onChange={(e) => setNewAnimal({ ...newAnimal, category: e.target.value as any })}
          />
          <Input
            label="Birth Date"
            type="date"
            value={newAnimal.date_of_birth}
            onChange={(e) => setNewAnimal({ ...newAnimal, date_of_birth: e.target.value })}
          />
        </div>
      </Modal>
    </div>
  );
}

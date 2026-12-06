'use client';

import { useState } from 'react';
import { Select, Input } from '@/components/ui';

const OTHER = '__other__';

/**
 * A dropdown of common choices with an "Other (type it in)" option that reveals
 * a free-text box — so frequent picks (e.g. CD&T, 8-way) are one tap, but
 * anything not listed can still be typed. Fully controlled by `value`.
 */
export function PickOrType({
  label,
  value,
  onChange,
  options,
  placeholder = 'Select…',
  otherPlaceholder = 'Type it in',
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: string[];
  placeholder?: string;
  otherPlaceholder?: string;
}) {
  const inList = !!value && options.includes(value);
  const [other, setOther] = useState<boolean>(!!value && !inList);
  const selectValue = other ? OTHER : inList ? value : '';

  return (
    <div>
      <Select
        label={label}
        value={selectValue}
        onChange={(e) => {
          const v = e.target.value;
          if (v === OTHER) {
            setOther(true);
            onChange('');
          } else {
            setOther(false);
            onChange(v);
          }
        }}
        options={[
          { value: '', label: placeholder },
          ...options.map((o) => ({ value: o, label: o })),
          { value: OTHER, label: 'Other (type it in)' },
        ]}
      />
      {other && (
        <Input
          className="mt-2"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={otherPlaceholder}
        />
      )}
    </div>
  );
}

// Common goat vaccines, dewormers and treatments for the health-record form.
export const TREATMENT_OPTIONS: string[] = [
  'CD&T',
  '8-way (clostridial)',
  'CD antitoxin',
  'Tetanus antitoxin',
  'Rabies',
  'Pneumonia vaccine',
  'BoSe / selenium',
  'Vitamin B complex',
  'Ivermectin (dewormer)',
  'Cydectin / moxidectin (dewormer)',
  'Valbazen / albendazole (dewormer)',
  'Safeguard / fenbendazole (dewormer)',
  'Penicillin',
  'Banamine',
  'Hoof trim',
  'Deworming',
];

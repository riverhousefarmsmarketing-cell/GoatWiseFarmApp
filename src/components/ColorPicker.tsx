'use client';

import { useState } from 'react';
import { Select, Input } from '@/components/ui';
import { GOAT_COLORS } from '@/lib/colorData';

const OTHER = '__other__';

/**
 * Color field: a dropdown of common goat colors with an "Other" option that
 * reveals a free-text box so any color/pattern can still be typed. Fully
 * controlled by `value` (the stored color string); `onChange` gets the final
 * string to save.
 */
export function ColorPicker({
  value,
  onChange,
  label = 'Color',
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  const inList = !!value && GOAT_COLORS.includes(value);
  // "Other" mode is on when there's a custom value, and latches once chosen.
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
          { value: '', label: 'Select color…' },
          ...GOAT_COLORS.map((c) => ({ value: c, label: c })),
          { value: OTHER, label: 'Other (type it in)' },
        ]}
      />
      {other && (
        <Input
          className="mt-2"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Type the color / pattern"
        />
      )}
    </div>
  );
}

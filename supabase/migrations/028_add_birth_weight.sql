-- 028_add_birth_weight.sql
--
-- Split weight into two distinct concepts:
--   * birth_weight  — the animal's weight at birth (fixed, entered once)
--   * weight        — the animal's current weight (updated over time)
--
-- The bulk kid-log import put BIRTH weights into animals.weight. Move those into
-- the new birth_weight column and clear weight, so "current weight" starts blank
-- (to be filled by a real weigh-in) rather than showing a months-old birth number.

alter table public.animals
  add column if not exists birth_weight numeric;

comment on column public.animals.birth_weight is
  'Weight at birth (lb), entered once. Current weight lives in animals.weight / weight_records.';

-- Migrate imported birth weights (rows whose notes record a "birth wt").
update public.animals
set birth_weight = weight,
    weight = null
where weight is not null
  and birth_weight is null
  and notes ilike '%birth wt%';

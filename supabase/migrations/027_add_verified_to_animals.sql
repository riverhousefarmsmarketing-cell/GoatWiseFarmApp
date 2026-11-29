-- 027_add_verified_to_animals.sql
--
-- A "verified" flag for animal records. Bulk imports (e.g. from historical kid
-- logs, with placeholder names like "Elinor - Girl 1") land as unverified so the
-- owner can work through them and confirm each one. Authoritative records (e.g.
-- registered animals entered from the registry) can be marked verified.
--
-- Defaults to false and is nullable-safe; existing rows become unverified.

alter table public.animals
  add column if not exists verified boolean not null default false;

comment on column public.animals.verified is
  'Owner has confirmed this record is correct (vs an unverified/placeholder import).';

# Supabase

- **[schemas/](schemas/)** defines the desired schema by topic. Read and edit the current definitions here.
- **[migrations/](migrations/)** records the SQL that upgrades existing databases. Only these files are deployed. Keep applied migrations unchanged.

For a **new, empty Supabase project**, run the migration files in version order in the SQL Editor. Verify that the `user-assets` bucket exists and is private; `009` skips bucket setup when `storage.policies` is absent. For a populated database, see [Existing installations](#existing-installations).

## Change the schema

Run `npm ci` at the repository root. The pinned Supabase CLI uses [declarative schemas](https://supabase.com/docs/guides/local-development/declarative-database-schemas) with the experimental `pg-delta` engine. On Windows, start Docker Desktop or Podman, or use a Linux checkout under WSL with Linux Node.js. Generation and checks need no linked project or production credentials.

1. Edit the relevant files in `schemas/`.
2. Run `npm run db:sync -- add_example_column` with a descriptive name. This writes timestamped SQL without applying it to your development or hosted database.
3. Review the SQL for data loss, locks, permissions and rollout order. Run `npm run db:check` and commit both sides together.

CI runs the same check. It compares the schemas built from migrations and declarations in disposable local databases. It cannot detect hosted-only changes or verify row contents.

For backfills, bucket records, feature flags or operations the generator cannot express, use `npx supabase migration new change_name`. Keep data changes out of `schemas/`, reflect any schema changes there, and test the migration against representative data.

## Existing installations

**Never replay `001` on a populated database. It drops `public.profiles` with `CASCADE`.** Versions `001`–`023` moved here unchanged. Projects that applied them in the SQL Editor can continue applying only new migrations there.

Before switching a hosted project to CLI deployment, check `npx supabase migration list --remote` against its actual deployment history. For each version verified as applied but missing from the ledger, an authorized operator can use `npx supabase migration repair --remote --status applied VERSION`. This records the version without executing the SQL. Confirm `npx supabase db push --remote --dry-run` lists only the intended pending migrations before deploying.

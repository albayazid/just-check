# Database changes

1. Edit the relevant `schemas/` files first. Keep one current definition per object, including constraints, indexes, triggers, RLS, function security settings and grants. Preserve formatting in unchanged function bodies: PostgreSQL stores comments and whitespace verbatim.
2. From the repository root, run `npm run db:sync -- describe_the_change`. Review the generated SQL in `migrations/` for data loss, locks, permissions and deployment order. Commit the declarations and migration together. Preserve applied migrations unchanged.
3. Keep data changes (including backfills, app configuration rows and storage buckets) in versioned migrations. For a data-only change, use `npx supabase migration new describe_the_change`. Keep DML out of `schemas/`.
4. Run `npm run db:check` before finishing. Resolve differences in the declarations or pending migrations. Test data changes separately. Never apply schema files directly, reset a hosted database, or change remote migration history as part of generation or verification.

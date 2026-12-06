## Summary
<!-- Describe what this PR changes and which assessment/module it addresses. -->

## Service Boundaries & Database Migrations
- [ ] Changes respect service ownership (`web` UI, `api` business truth, `pricing-rec` deterministic math/recommendations)
- [ ] Any schema changes include idempotent forward SQL migrations in `apps/api/db/migrations/`
- [ ] Concurrency / idempotency edge cases reviewed (`FOR UPDATE`, `Idempotency-Key`, `webhook_events`)

## Verification
- [ ] `npm run typecheck` passes
- [ ] `npm run test` (API, Web, Python pytest) passes
- [ ] No secrets or `.env` values committed

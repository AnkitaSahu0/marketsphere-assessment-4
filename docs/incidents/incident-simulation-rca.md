# Assessment 15: Marketplace Incident Simulation & RCA

This document records Root Cause Analysis (RCA), reproduction, implemented safeguards, and automated verification for the six required production incident scenarios.

---

## Incident 1: Overselling Last-Unit Inventory Under Concurrent Checkout
- **Symptom**: Two customers submit checkout for the final 1 unit of `NF-SOL-PINE` simultaneously; without locking, both read `available = 1` and create two orders for 1 unit.
- **Root Cause**: Read-then-write race condition without row-level mutual exclusion or database invariant checks.
- **Fix & Prevention**:
  1. `apps/api/db/migrations/001_init.sql`: Database constraint `CHECK (reserved <= on_hand)` on `inventory_balances`.
  2. `apps/api/src/modules/checkout/checkout.routes.ts`: Wraps checkout in a database transaction acquiring `SELECT ... FOR UPDATE` locks sorted deterministically by `variant_id`.
- **Verification**: `apps/api/src/tests/commerce.test.ts` → `"prevents overselling when two customers simultaneously buy the last 1 unit"` executes parallel `Promise.all` checkouts and asserts `[201, 409]` with `INSUFFICIENT_STOCK`.

## Incident 2: Stale Stock Locked by Abandoned Checkouts
- **Symptom**: Customers initiate checkout, abandon payment, and inventory remains indefinitely locked in `reserved`.
- **Root Cause**: Missing TTL expiry reaper for unconfirmed `stock_reservations`.
- **Fix & Prevention**:
  1. `stock_reservations` carries `expires_at` (15-minute hold).
  2. `apps/api/src/infra/jobs.ts` runs `expireStaleReservations()` periodically (and via `POST /api/v1/inventory/reservations/expire`) inside a transaction that decrements `reserved` and writes an idempotent `release` entry to `stock_ledger`.
- **Verification**: `commerce.test.ts` → `"releases expired stock reservations back to available inventory"`.

## Incident 3: Payment/Order Mismatch & Duplicate Payment Webhooks
- **Symptom**: Payment provider retries `payment.captured` webhook; naive handler commits stock twice or rejects with 500.
- **Root Cause**: Missing webhook event deduplication and non-idempotent order state transition.
- **Fix & Prevention**:
  1. HMAC-SHA256 signature verification (`verifyWebhookSignature` on raw request buffer).
  2. `webhook_events` table with `UNIQUE(provider, provider_event_id)` + `commitOrderPaymentTx` checking `order.status !== 'awaiting_payment'`.
- **Verification**: `commerce.test.ts` → `"handles idempotent checkout retries and duplicate payment webhooks safely"`.

## Incident 4: Slow Catalog Search & N+1 Queries
- **Symptom**: Catalog discovery queries degrade as products and balances grow.
- **Root Cause**: Unindexed `LOWER(title)` filter scans and per-product balance queries.
- **Fix & Prevention**:
  1. `apps/api/db/migrations/002_indexes_and_audit.sql` adds `idx_products_category_status`, `idx_products_title_lower`, `idx_inventory_variant`, `idx_orders_customer_created`.
  2. Single aggregated `GROUP BY` query with Redis/memory short-TTL caching and explicit prefix invalidation on writes.

## Incident 5: Failed Shipping Carrier Callback
- **Symptom**: Carrier webhook arrives before shipment record syncs or transiently fails.
- **Root Cause**: Synchronous failure drops tracking state updates permanently.
- **Fix & Prevention**:
  1. `POST /api/v1/payments/webhooks/shipping` logs failed events in `webhook_events` (`status = 'failed'`) and enqueues a retry-safe record in `background_jobs` (`status = 'queued'`), returning `202 Accepted` so admins/workers can replay safely.

## Incident 6: Duplicate Refund Execution
- **Symptom**: Two support agents or double-clicked UI requests trigger two refunds for a single RMA return.
- **Root Cause**: Refund endpoint lacks row-level locking on `returns` and `payments` and lacks idempotency keys.
- **Fix & Prevention**:
  1. `POST /api/v1/returns/:id/resolve` locks both `returns` and `payments` rows `FOR UPDATE`, checks `ret.status === 'refunded'`, enforces `CHECK (refunded_cents <= amount_cents)` in PostgreSQL, and uses deterministic `refund:${ret.id}` idempotency keys.
- **Verification**: `commerce.test.ts` → `"handles partial fulfillment, returns, and prevents duplicate refunds"`.

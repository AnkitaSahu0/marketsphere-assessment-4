# MarketSphere Architecture & Database Design

## 1. System Architecture & Service Boundaries

MarketSphere separates user experience, authoritative commerce state, and bounded deterministic computation across three cleanly bounded services:

```mermaid
flowchart LR
  Browser["Next.js 15 App Router (Port 3000)\nStorefront & Role Portals"] -->|REST + JWT| API["Express Core API (Port 4000)\nAuth, Catalog, Cart, Checkout, Orders, Webhooks"]
  API -->|SQL Transactions\nRow Locks FOR UPDATE| PG[("PostgreSQL 16\nSystem of Record")]
  API -->|Catalog Cache\nTTL Invalidation| Redis[("Redis 7\nCache")]
  API -->|HTTP + Request ID\nRetry & Fallback| PySvc["Python FastAPI (Port 8001)\nPricing, Feeds & Recommendations"]
  Pay["SandboxPay Webhook\nHMAC-SHA256"] -->|Signed Event| API
  Ship["SandboxShip Callback\nHMAC-SHA256"] -->|Signed Event| API
```

### Authoritative Data Ownership
- **PostgreSQL (`apps/api/db/migrations/`)** is the sole system of record for users, refresh tokens, sellers, products/SKUs, warehouse balances, stock ledger, reservations, orders, payments, shipments, returns, and settlements.
- **Express API (`apps/api/`)** owns authentication, RBAC, resource ownership enforcement, transactional state transitions, webhook verification/deduplication, and idempotency keys.
- **Python FastAPI (`services/pricing-rec/`)** is stateless and owns deterministic cent-accurate pricing/promotion/commission math (`Decimal`), catalog feed normalization, and explainable recommendation scoring.
- **Next.js (`apps/web/`)** is a pure presentation & client state layer (TanStack Query + Zod); no business rules or pricing authority live only in the browser.

## 2. Database Entity-Relationship Diagram

```mermaid
erDiagram
  users ||--o| sellers : "owns"
  users ||--o{ refresh_tokens : "issues"
  sellers ||--o{ products : "publishes"
  categories ||--o{ products : "classifies"
  products ||--o{ product_variants : "has SKUs"
  product_variants ||--o{ inventory_balances : "stocked in"
  warehouses ||--o{ inventory_balances : "stores"
  product_variants ||--o{ stock_ledger : "audits"
  users ||--o{ orders : "places"
  orders ||--o{ order_items : "contains"
  orders ||--o{ stock_reservations : "holds"
  orders ||--o{ payments : "settled by"
  orders ||--o{ shipments : "dispatched via"
  orders ||--o{ returns : "claims RMA"
  sellers ||--o{ seller_settlements : "paid via"
```

## 3. Concurrent Checkout & Payment Data Flow

```mermaid
sequenceDiagram
  participant C1 as Customer A
  participant C2 as Customer B
  participant API as Express API
  participant DB as PostgreSQL
  participant PY as FastAPI Pricing

  par Last 1 unit race
    C1->>API: POST /checkout (Idempotency-Key: k1)
    C2->>API: POST /checkout (Idempotency-Key: k2)
  end
  API->>DB: BEGIN + SELECT ... FOR UPDATE (inventory_balances)
  Note over DB: Customer A acquires row lock first
  API->>PY: POST /v1/pricing/evaluate
  PY-->>API: Deterministic totals + commission
  API->>DB: reserved += 1 (CHECK reserved <= on_hand) + INSERT order + COMMIT
  API-->>C1: 201 Created (Stock Reserved 15m)
  Note over DB: Customer B lock unblocks; sees available = 0
  API->>DB: ROLLBACK
  API-->>C2: 409 INSUFFICIENT_STOCK
```

## 4. Concurrency, Reliability & Trade-Off Decisions
1. **Overselling prevention**: Chosen `SELECT ... FOR UPDATE` on `inventory_balances` sorted deterministically by `variant_id, warehouse_id` + PostgreSQL `CHECK (reserved <= on_hand)` rather than optimistic locking alone, guaranteeing zero overselling under contention with zero lost updates.
2. **Dual-driver PostgreSQL support**: Standard `pg.Pool` is used in Docker/staging/production, while `@electric-sql/pglite` (embedded PostgreSQL WASM) allows full SQL transaction, constraint, and `FOR UPDATE` fidelity locally without requiring Docker Desktop or a system Postgres daemon.
3. **Cache invalidation**: Product discovery queries are cached with short TTL (15–60s) in Redis (falling back to bounded in-memory TTL cache locally) and explicitly invalidated whenever inventory, products, or seller statuses change.

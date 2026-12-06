# MarketSphere — Multi-Vendor Commerce, Inventory & Order Platform

MarketSphere is a full-stack multi-vendor e-commerce marketplace built across **Next.js 15 (App Router + TypeScript + Tailwind CSS)**, **Node.js/Express REST API**, **Python 3 FastAPI** (pricing, catalog feed normalization, and explainable recommendations), **PostgreSQL**, and **Redis**.

---

## Architecture Overview

| Service | Port | Responsibility |
| --- | --- | --- |
| `apps/web` | `3000` | Next.js App Router storefront, home page, checkout, order tracking, and role portals (`/seller`, `/warehouse`, `/support`, `/admin`) |
| `apps/api` | `4000` | Express REST API, JWT + rotating refresh auth, RBAC, atomic inventory locks, idempotent checkout, sandbox webhooks, Swagger docs (`/api/docs`) |
| `services/pricing-rec` | `8001` | Python FastAPI deterministic pricing/commission calculator, bulk catalog feed validator, and explainable recommendation service |
| PostgreSQL 16 | `5432` | Authoritative system of record (19+ normalized tables, constraints, `FOR UPDATE` locking, migrations). Supports embedded PGlite locally when PG daemon is absent |
| Redis 7 | `6379` | Catalog query caching & invalidation (graceful in-memory fallback locally) |

See [docs/architecture.md](docs/architecture.md) for Mermaid architecture, ER, and concurrency sequence diagrams, and [docs/incidents/incident-simulation-rca.md](docs/incidents/incident-simulation-rca.md) for Assessment 15 Incident RCA & verification.

---

## Local Development Setup

### Prerequisites
- Node.js `>= 20` (tested on `v24.15.0`)
- Python `>= 3.11` (tested on `3.14.7`)
- Optional: Docker & Docker Compose for full containerized PostgreSQL + Redis stack

### 1. Environment & Dependencies
```bash
cp .env.example .env
npm install
python -m pip install -r services/pricing-rec/requirements.txt
```

### 2. Database Migrations & Seed
```bash
npm run db:migrate
npm run db:seed
```
*(In local dev with `USE_PGLITE=true`, Express automatically runs migrations and seeds embedded PostgreSQL stored at `apps/api/.pglite-data` on boot.)*

### 3. Start All Services
```bash
npm run dev
```
- Storefront & Home Page: `http://localhost:3000`
- Express REST API: `http://localhost:4000`
- OpenAPI / Swagger UI: `http://localhost:4000/api/docs`
- Python FastAPI Docs: `http://localhost:8001/docs`

### 4. Containerized Docker Stack
```bash
docker compose up --build
```

---

## Automated Tests

```bash
# Run all suites (API Supertest/Vitest + Web RTL/Vitest + Python pytest/HTTPX)
npm test

# Individual suites & checks
npm run test:api
npm run test:web
npm run test:py
npm run typecheck
npm run build
```

---

## Assessment Coverage Matrix (01–15)

| # | Assessment | Key Implementation Locations |
| --- | --- | --- |
| 01 | Marketplace storefront & seller UI | `apps/web/src/app/` (`page.tsx`, `catalog/`, `products/[slug]/`, `cart/`, `checkout/`, `orders/`, `seller/`, `warehouse/`, `support/`, `admin/`) |
| 02 | Commerce backend APIs | `apps/api/src/modules/` (`auth`, `catalog`, `sellers`, `inventory`, `cart`, `checkout`, `orders`, `payments`, `returns`) |
| 03 | Commerce database model | `apps/api/db/migrations/001_init.sql`, `002_indexes_and_audit.sql`, `src/db/seed.ts` |
| 04 | Marketplace security | JWT + refresh reuse detection (`auth.routes.ts`), RBAC & seller ownership, Helmet, rate limits, magic-byte upload validation (`integrations.ts`) |
| 05 | Python pricing & feed engine | `services/pricing-rec/app/pricing_engine.py`, `feed_engine.py` |
| 06 | FastAPI recommendation service | `services/pricing-rec/app/recommender.py` (co-occurrence + explainable cold-start fallbacks) |
| 07 | Inventory reservation engine | `checkout.routes.ts` (`FOR UPDATE` locks), `infra/jobs.ts` (expiry reaper), `stock_ledger` |
| 08 | Commerce third-party integrations | `infra/integrations.ts`, `payments.routes.ts` (HMAC-SHA256 webhook verification & deduplication) |
| 09 | Docker marketplace environment | `docker-compose.yml`, `apps/api/Dockerfile`, `apps/web/Dockerfile`, `services/pricing-rec/Dockerfile` |
| 10 | Git collaboration & reviews | `.github/PULL_REQUEST_TEMPLATE.md`, `.github/CODEOWNERS`, forward SQL migrations |
| 11 | Marketplace CI/CD | `.github/workflows/ci.yml`, `.github/workflows/cd.yml` |
| 12 | Commerce test suite | `apps/api/src/tests/commerce.test.ts`, `apps/web/src/tests/storefront.test.tsx`, `apps/web/e2e/storefront.spec.ts`, `services/pricing-rec/tests/` |
| 13 | Marketplace API documentation | `docs/api/openapi.yaml`, `docs/api/MarketSphere.postman_collection.json`, Swagger UI at `/api/docs` |
| 14 | Marketplace deployment | `docker-compose.yml`, `.github/workflows/cd.yml`, `.env.example`, `/health` & `/ready` & `/metrics` |
| 15 | Marketplace incident simulation | `docs/incidents/incident-simulation-rca.md` & automated regression tests in `commerce.test.ts` |

## Known Limitations & Sandbox Boundaries
- Payment processing (`SandboxPay`), shipping label generation (`MarketShip Express`), and transactional email notifications operate in deterministic sandbox mode; no real financial credentials or card numbers are accepted or stored.
- Local non-Docker runs default to embedded PostgreSQL (`@electric-sql/pglite`) and an in-memory TTL cache fallback if local PostgreSQL/Redis daemons are not installed; switching `USE_PGLITE=false` and providing `DATABASE_URL` + `REDIS_URL` targets external PostgreSQL/Redis seamlessly.

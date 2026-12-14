# Blink

> A production-ready URL shortener with built-in analytics, written in TypeScript.

<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Express.js-000000?style=for-the-badge&logo=express&logoColor=white" alt="Express.js">
  <img src="https://img.shields.io/badge/React-61DAFB?style=for-the-badge&logo=react&logoColor=20232A" alt="React">
  <img src="https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white" alt="PostgreSQL">
  <img src="https://img.shields.io/badge/Redis-DC382D?style=for-the-badge&logo=redis&logoColor=white" alt="Redis">
  <img src="https://img.shields.io/badge/BullMQ-FF6F00?style=for-the-badge" alt="BullMQ">
  <img src="https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker">
  <img src="https://img.shields.io/badge/Prometheus-E6522C?style=for-the-badge&logo=prometheus&logoColor=white" alt="Prometheus">
</p>

## Tech Stack

| Area | Technology | Role |
| --- | --- | --- |
| **Runtime** | Node.js 20+ (ESM) | JavaScript runtime |
| **Language** | TypeScript 5 (strict) | Type safety across frontend & backend |
| **Backend Framework** | Express.js 5 | HTTP server, routing, middleware |
| **Frontend Framework** | React 19 + Vite | SPA with TanStack Query, React Router 7 |
| **Database** | PostgreSQL 16 + node-pg-migrate | Relational storage, partitioned analytics table |
| **Cache & Queue** | Redis 7 + BullMQ | Cache-aside pattern, job queue (concurrency 10) |
| **Auth** | Argon2id + JWT + Cookie sessions | Stateless JWT + server-side sessions, CSRF double-submit |
| **Validation** | Zod 3 | Schema validation on request boundaries |
| **Styling** | Tailwind CSS 4 + Radix UI | Utility-first CSS, accessible primitives |
| **Observability** | Prometheus (prom-client) + Pino | Counters, histograms, gauges; structured logging |
| **Security** | Helmet (CSP/HSTS), CORS allowlist, rate limiting | Hardened headers, IP-aware limiting, input validation |
| **Container** | Multi-stage Dockerfile | Non-root user, migrations bundled |
| **CI/CD** | GitHub Actions | Lint, build, Docker build on push/PR |

## Overview

Blink is a full-stack URL shortener built to demonstrate production-grade engineering practices. It handles the core shortening workflow — create, resolve, redirect — while layering on analytics, caching, security, and observability patterns used in real systems.

**Target audience**: Developers evaluating a reference implementation of a short-link service with analytics, or recruiters reviewing a backend-heavy full-stack project.

**Normal workflow**:
1. User authenticates (register/login) — receives HttpOnly cookies (access + refresh tokens) plus a CSRF token
2. User creates a short link via the dashboard — alias optional, expiry optional
3. Visitor hits the short link — server resolves via cache-aside (alias → short code → DB), records a redirect, enqueues analytics fire-and-forget
4. Background worker batches analytics events into a partitioned PostgreSQL table
5. Dashboard shows aggregated stats (clicks, geography, devices, browsers, bots) with pagination and search

## Features

- **Short link management** — Create, list, search, paginate, delete; optional custom alias and TTL
- **Fast redirects** — Cache-aside with negative caching (5 min TTL), alias hierarchy, latency histogram (~p50 < 5ms cached)
- **Analytics pipeline** — Fire-and-forget enqueue, BullMQ worker (10 concurrent), UA parsing + geoip, IP hashing (SHA-256 + salt), UUID v5 deduplication, batch inserts
- **Partitioned analytics storage** — Table partitioned by `short_code` hash; indexes on `short_code` and `timestamp`
- **Auth & sessions** — Argon2id password hashing, JWT (15 min access / 7 day refresh), fingerprint-bound server sessions, cookie-only (SameSite=None; Secure in prod)
- **CSRF protection** — Double-submit pattern with per-session tokens, cookie + header verification
- **Rate limiting** — Redis-backed, sliding window, per-IP and per-email on auth endpoints
- **Security headers** — Helmet CSP (strict), HSTS, Permissions-Policy, CORS strict allowlist, HPP protection
- **Prometheus metrics** — Cache hits/misses by type, redirect latency histogram, queue failures, malicious URL attempts, active URLs gauge
- **Graceful shutdown** — SIGINT/SIGTERM handling, worker drain, Redis/PG pool close
- **Frontend** — React 19, TanStack Query v5, React Router 7, react-hook-form + Zod, QR code generation, dark mode

## Architecture

```mermaid
flowchart TD
    Client[Client Browser] -->|HTTPS| API[Express.js API :3000]
    Client -->|Static Assets| FE[Vite Dev Server :5173]

    subgraph Auth[Authentication]
        API -->|Issue/Verify JWT| JWT[(JWT Tokens)]
        API -->|Session Store| PG[(PostgreSQL)]
        API -->|CSRF Token| CSRF[Double-Submit CSRF]
        API -->|Rate Limit| RL[Redis Rate Limiter]
    end

    subgraph Cache[Cache Layer]
        API -->|Cache-Aside Read| Redis[(Redis)]
        API -->|Invalidate on Write| Redis
    end

    subgraph Redirect[Redirect Path]
        API -->|Resolve Alias/ShortCode| Redis
        Redis -.->|Miss| PG
        API -->|Emit Analytics Event| Queue[BullMQ Queue : Redis]
    end

    subgraph Analytics[Analytics Pipeline]
        Queue -->|Concurrency 10| Worker[Analytics Worker]
        Worker -->|Parse UA + GeoIP| Worker
        Worker -->|Hash IP + Dedup| Worker
        Worker -->|Batch Insert| PG_Analytics[(Partitioned Analytics Table)]
    end

    subgraph Metrics[Observability]
        API -->|Counters/Histograms| Prom[Prometheus /metrics]
        Worker -->|Queue Metrics| Prom
    end

    subgraph Security[Security Controls]
        API -->|Helmet CSP/HSTS| Client
        API -->|CORS Allowlist| Client
        API -->|Input Validation Zod| API
    end

    style Client fill:#e3f2fd
    style API fill:#fff3e0
    style FE fill:#e8eaf6
    style Redis fill:#ffebee
    style PG fill:#e8f5e9
    style PG_Analytics fill:#e8f5e9
    style Queue fill:#fff8e1
    style Worker fill:#fff8e1
    style Prom fill:#fce4ec
```

**Request flow**: Incoming requests hit Express. Auth endpoints enforce rate limits and CSRF. The redirect path (`/r/:code`) resolves via Redis cache-aside (alias cache → short-code cache → DB), emits a redirect response immediately, then fire-and-forgets an analytics event to BullMQ. The worker consumes at concurrency 10, enriches with UA/geoip, hashes the IP, deduplicates via UUID v5, and batch-inserts into the partitioned analytics table. Prometheus metrics are scraped from `/metrics`.

## Getting Started

### Prerequisites

- Node.js 20+
- PostgreSQL 16+
- Redis 7+
- pnpm 9+ (lockfile present)

### Installation

```bash
# From repository root
cd backend && pnpm install
cd ../frontend && pnpm install
```

### Configuration

Copy the example env file and fill in values:

```bash
cp backend/.env.example backend/.env
```

Required variables (see `backend/.env.example` for full list):

| Variable | Description | Required |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (e.g., `postgresql://user:pass@localhost:5432/blink`) | Yes |
| `REDIS_URL` | Redis connection string (e.g., `redis://localhost:6379`) | Yes |
| `JWT_SECRET` | 32+ char secret for access tokens | Yes |
| `JWT_REFRESH_SECRET` | 32+ char secret for refresh tokens | Yes |
| `CSRF_SECRET` | Secret for signing CSRF tokens | Yes |
| `SESSION_SECRET` | Secret for session cookie signing | Yes |
| `NODE_ENV` | `development` or `production` | Yes |
| `FRONTEND_URL` | Origin for CORS allowlist (e.g., `http://localhost:5173`) | Yes |
| `COOKIE_DOMAIN` | Cookie domain (empty for localhost) | No |
| `RATE_LIMIT_WINDOW_MS` | Sliding window (default: 900000) | No |
| `RATE_LIMIT_MAX` | Max requests per window (default: 100) | No |

Production guardrails: `.env.example` documents `NODE_ENV=production` requirements — `COOKIE_DOMAIN` must be set, `FRONTEND_URL` must be HTTPS, `SECURE_COOKIES=true`.

### Run Locally

**Terminal 1 — Backend API** (runs migrations, starts server on :3000):

```bash
cd backend
pnpm run dev
```

**Terminal 2 — Frontend** (Vite dev server on :5173, proxies `/api` to backend):

```bash
cd frontend
pnpm run dev
```

**Terminal 3 — Analytics Worker** (optional, for full analytics pipeline):

```bash
cd backend
pnpm run worker
```

Visit `http://localhost:5173`. Register an account, create a short link, test the redirect.

### Run with Docker

```bash
# Build and start all services (PostgreSQL, Redis, backend, worker, frontend)
docker compose up --build
```

The multi-stage `backend/Dockerfile` runs migrations on startup, drops to non-root user, and copies only production artifacts.

## Project Structure

```
Blink/
├── backend/
│   ├── src/
│   │   ├── app.ts                 # Express app, full middleware stack
│   │   ├── server.ts              # Entry point, graceful shutdown
│   │   ├── auth/                  # Auth service, routes, middleware
│   │   ├── url/                   # URL service, repository, routes
│   │   ├── redirect/              # Optimized redirect path
│   │   ├── analytics/             # Worker, producer, repository
│   │   ├── metrics/               # Prometheus metrics
│   │   ├── infra/                 # Database pool, Redis client
│   │   └── utils/                 # IP extraction, UA parsing, geoip
│   ├── migrations/                # node-pg-migrate scripts
│   ├── Dockerfile                 # Multi-stage build
│   └── .env.example               # Documented env contract
├── frontend/
│   ├── src/
│   │   ├── pages/                 # Dashboard, Login, Register
│   │   ├── components/            # UI primitives (Radix + Tailwind)
│   │   ├── hooks/                 # TanStack Query hooks
│   │   ├── api/                   # Axios instance (10s timeout)
│   │   └── utils/                 # Form validation (Zod)
│   ├── vite.config.ts             # Proxy /api to :3000
│   └── Dockerfile
├── docker-compose.yml             # Full stack orchestration
├── .github/workflows/backend-ci.yml # Lint + build + docker build
└── README.md
```

## Usage

### Create a Short Link (Authenticated)

```bash
curl -X POST http://localhost:3000/api/urls \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: <csrf-token>" \
  -b "cookies.txt" \
  -d '{"originalUrl": "https://example.com/very/long/path", "alias": "mylink", "expiresAt": "2025-12-31T23:59:59Z"}'
```

Response:

```json
{
  "shortCode": "mylink",
  "shortUrl": "http://localhost:3000/r/mylink",
  "originalUrl": "https://example.com/very/long/path",
  "expiresAt": "2025-12-31T23:59:59Z",
  "createdAt": "2025-01-15T10:30:00Z"
}
```

### Redirect (Public)

```bash
curl -I http://localhost:3000/r/mylink
# 302 Found → Location: https://example.com/very/long/path
```

### View Analytics (Authenticated)

```bash
curl http://localhost:3000/api/analytics/mylink \
  -b "cookies.txt"
```

Returns aggregated stats: total clicks, last accessed, country/region/device/OS/browser breakdowns, bot count.

## Testing

| Command | Scope |
| --- | --- |
| `cd backend && pnpm run lint` | ESLint (TypeScript) |
| `cd backend && pnpm run build` | TypeScript compile check |
| `cd frontend && pnpm run lint` | ESLint + Prettier |
| `cd frontend && pnpm run build` | Vite production build |

CI runs these on every push/PR to `main` (see `.github/workflows/backend-ci.yml`). No unit/integration test suite is configured — this is a deliberate gap for a portfolio project.

## Deployment

**Configured targets**: Render (backend + worker + PostgreSQL + Redis), Vercel (frontend).

**GitHub Actions** (`.github/workflows/backend-ci.yml`):
- Lint → Type-check → Build → Docker build on every push/PR to `main`
- No deploy step — manual promotion to Render/Vercel

**Production checklist** (from `.env.example` and code):
- `NODE_ENV=production`
- `COOKIE_DOMAIN` set to your domain
- `FRONTEND_URL` uses HTTPS
- `SECURE_COOKIES=true`
- `JWT_SECRET` / `JWT_REFRESH_SECRET` / `CSRF_SECRET` / `SESSION_SECRET` rotated, 32+ chars
- PostgreSQL and Redis managed instances with TLS
- Run migrations: `pnpm run migrate` (or let Docker entrypoint handle it)

## Security

| Control | Implementation |
| --- | --- |
| **Password hashing** | Argon2id (memory-hard, configurable params) |
| **Token storage** | HttpOnly cookies (access 15 min, refresh 7 days), SameSite=None; Secure in prod |
| **CSRF** | Double-submit pattern, per-session token in cookie + header |
| **Rate limiting** | Redis sliding window, per-IP (global) + per-email (auth endpoints) |
| **Headers** | Helmet: CSP (script-src 'self'), HSTS (1 year, preload), Permissions-Policy, X-Frame-Options: DENY |
| **CORS** | Strict allowlist from `FRONTEND_URL`, credentials enabled |
| **Input validation** | Zod schemas on all request bodies/query/params |
| **IP extraction** | Proxy-aware (`x-forwarded-for`, `x-real-ip`) with trusted proxy config |
| **Malicious URL detection** | Blacklist table + heuristic checks, Prometheus counter |
| **Analytics privacy** | IP hashed (SHA-256 + salt), no raw IP stored, UA parsed server-side |

## License

MIT — see `LICENSE` file for details.
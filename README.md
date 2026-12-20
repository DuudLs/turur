<img src="assets/icon.svg" width="64" height="64" alt="Turur icon">

# Turur — Micro-CRM & Quote Generator

A full-stack Micro-CRM and quote generator for small service businesses. Manage clients, build itemized quotes with live tax and total previews, and share secure public links where clients can accept or reject proposals.

## Features

- **Role-based JWT authentication** (`ADMIN` and `USER`) stored in `HttpOnly` cookies, with server-side user re-verification on every protected request.
- **Scoped client management** — regular `USER` accounts only view and quote their own clients; `ADMIN` accounts can manage all clients and quotes.
- **Interactive `QuoteBuilder`** — dynamically add/remove line items (`useFieldArray`), validate inputs with Zod, and preview exact `ROUND_HALF_UP` totals using `BigInt` math that matches backend calculations to the cent.
- **Authoritative server-side pricing** — totals (`subtotal`, `taxAmount`, `total`) are always calculated on the backend with `Prisma.Decimal` inside a database transaction; client-supplied total fields are rejected.
- **Concurrency-safe quote numbering** — sequential yearly identifiers (`Q-YYYY-0001`) backed by a `QuoteCounter` table.
- **Sanitized public quote links** — unauthenticated `/quote/:publicToken` view hides internal notes, owner details, and private client contact information, and allows atomic one-time `ACCEPTED` / `REJECTED` responses while status is `SENT`.

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite, Tailwind CSS v4, React Hook Form, Zod |
| **Backend** | Node.js, Express 4, TypeScript, Zod, `jsonwebtoken`, `express-rate-limit` |
| **Database** | PostgreSQL 16 (Docker Compose), Prisma ORM 6 |
| **Auth** | HS256 JWT in `HttpOnly` cookies + `scrypt` password hashing with `timingSafeEqual` |

## Project Structure

```text
turur/
├── docker-compose.yml              # PostgreSQL 16 container
├── package.json                    # npm workspaces & root scripts
├── .env.example                    # Environment variable template
├── prisma/
│   ├── schema.prisma               # User, Client, Quote, QuoteItem, QuoteCounter
│   └── seed.ts                     # Idempotent demo data seeder
├── backend/
│   └── src/
│       ├── app.ts                  # Express app, CORS, routes, error handlers
│       ├── server.ts               # Server entry point & graceful shutdown
│       ├── lib/prisma.ts           # Prisma client singleton
│       ├── middleware/auth.ts      # JWT verification & RBAC middleware
│       ├── schemas/quote.schema.ts # Strict Zod validation schemas
│       ├── utils/
│       │   ├── password.ts         # scrypt hashing & constant-time compare
│       │   └── quotePricing.ts     # Server-side Decimal pricing engine
│       ├── controllers/
│       │   └── quote.controller.ts # Create, public fetch, public respond
│       └── routes/
│           ├── auth.routes.ts
│           ├── client.routes.ts
│           ├── quote.routes.ts
│           └── quoteManagement.routes.ts
└── frontend/
    └── src/
        ├── App.tsx                 # Login, CRM workspace & routing
        └── components/
            ├── QuoteBuilder.tsx    # Dynamic line-item quote builder
            └── PublicQuoteView.tsx # Client-facing accept/reject view
```

## Getting Started

### Prerequisites

- **Node.js** 20+ and **npm**
- **Docker** (Docker Desktop or Docker Engine)

> **macOS note:** If `docker` is not on your `PATH`, add Docker Desktop's binaries first:
> ```bash
> export PATH="/Applications/Docker.app/Contents/Resources/bin:$PATH"
> ```

### 1. Configure environment variables

Copy `.env.example` to `.env` and set a strong `JWT_SECRET` (at least 32 characters):

```bash
cp .env.example .env
node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
```

### 2. Install dependencies & start PostgreSQL

```bash
npm install
npm run db:up
```

### 3. Push schema & seed demo data

```bash
npm run db:generate
npm run db:push
npm run db:seed
```

### 4. Start development servers

Run in two terminals:

```bash
# Terminal 1 — Backend API (http://localhost:3001)
npm run dev:backend

# Terminal 2 — Frontend (http://localhost:5173)
npm run dev:frontend
```

Vite proxies `/api/*` requests to `http://127.0.0.1:3001`, keeping cookies same-origin in local development.

## Demo Accounts

Created automatically by `npm run db:seed`:

| Role | Email | Password | Scope |
| --- | --- | --- | --- |
| `USER` | `user@microcrm.local` | `User123!` | Own 2 demo clients and quotes |
| `ADMIN` | `admin@microcrm.local` | `Admin123!` | All clients and quotes |

Sample public quote link (status `SENT`):

```text
http://localhost:5173/quote/22222222-2222-4222-8222-222222222201
```

## API Overview

### Health & Auth

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | API and database health check |
| `POST` | `/api/auth/login` | Public | Authenticate and set `HttpOnly` JWT cookie |
| `POST` | `/api/auth/logout` | Public | Clear authentication cookie |
| `GET` | `/api/auth/me` | Required | Return current authenticated user |

### Clients

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/clients` | `USER` / `ADMIN` | List clients (scoped by owner for `USER`) |
| `POST` | `/api/clients` | `USER` / `ADMIN` | Create a new client |

### Quotes

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/quotes` | `USER` / `ADMIN` | List quotes (scoped by owner for `USER`) |
| `POST` | `/api/quotes` | `USER` / `ADMIN` | Create a `DRAFT` quote (totals calculated server-side in a transaction) |
| `PATCH` | `/api/quotes/:id/send` | `USER` / `ADMIN` | Transition a `DRAFT` quote to `SENT` |
| `GET` | `/api/quotes/public/:publicToken` | Public (rate-limited) | Fetch sanitized non-`DRAFT` quote for client viewing |
| `PATCH` | `/api/quotes/public/:publicToken/respond` | Public (rate-limited) | Accept or reject a `SENT` quote (`ACCEPTED` / `REJECTED`) |

## Security Decisions

- **No trusted client totals:** `createQuoteSchema` uses `.strict()`, rejecting unexpected fields such as `total`, `subtotal`, `taxAmount`, `ownerId`, or `status`. All monetary values are recomputed server-side with `Prisma.Decimal` (`ROUND_HALF_UP`).
- **IDOR protection:** When creating or sending quotes, `USER` ownership is enforced inside the Prisma query and returns `404` for both missing and unowned records to avoid leaking record existence.
- **Public endpoint hardening:**
  - `DRAFT` quotes return `404` on public routes.
  - Explicit Prisma `select` allow-lists exclude internal client `notes`, `email`, `phone`, IDs, and all owner details.
  - Responses include `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
  - Public read and respond routes are rate-limited (`60` and `10` requests per 15 minutes, respectively).
- **Race-condition safety:** Public quote responses use an atomic conditional `updateMany` inside a transaction checking `status: SENT` (and `validUntil >= now` for `ACCEPTED`), returning `409` on duplicate responses and `410` on expired acceptances.
- **Session revocation:** `requireAuth` re-reads the user from the database on every request so deleted accounts or role changes take effect immediately.

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run db:up` | Start PostgreSQL container in Docker |
| `npm run db:down` | Stop PostgreSQL container (preserves volume data) |
| `npm run db:generate` | Generate Prisma Client |
| `npm run db:push` | Push Prisma schema to PostgreSQL |
| `npm run db:seed` | Seed demo users, clients, and a sample `SENT` quote |
| `npm run dev:backend` | Run Express API with watch mode (`tsx watch`) |
| `npm run dev:frontend` | Run Vite dev server |
| `npm run typecheck` | Run TypeScript checks in both workspaces |
| `npm run build` | Build backend and frontend for production |

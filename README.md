# SaveSlot — Limited-Capacity Event Booking Engine

A Next.js (App Router) + TypeScript + PostgreSQL booking engine built to guarantee **zero oversells**, **automatic 2-minute hold expiration**, **idempotent confirmation**, **server-side ownership**, and **exact seat reconciliation** under concurrent load.

---

## Guarantees (G1–G5)

| Gate | Guarantee | Enforcement Mechanism |
| :--- | :--- | :--- |
| **G1** | **No oversell, ever** | Atomic conditional SQL `UPDATE events SET available_seats = available_seats - $2 WHERE id = $1 AND available_seats >= $2` inside `BEGIN ... COMMIT`, backed by `CHECK (available_seats >= 0 AND available_seats <= total_capacity)`. |
| **G2** | **Holds release themselves** | Dual-layer reclamation: (1) Lazy expiry CTE (`reclaimExpiredHolds`) runs inside `GET /api/events`, `GET /api/bookings`, and `POST /api/holds`; (2) 15-second background sweeper (`src/lib/sweeper.ts` via `src/instrumentation.ts`) + `GET /api/cron/sweep`. |
| **G3** | **Confirm is idempotent** | Client generates a single `crypto.randomUUID()` per hold and sends it in `Idempotency-Key` (`400` if missing). Enforced via `UNIQUE (user_id, idempotency_key)` on `bookings` and post-`FOR UPDATE` re-checks for concurrent duplicate retries (`200 OK` replay). |
| **G4** | **Owners only** | `userId` is extracted strictly from the verified `HttpOnly` JWT cookie (`requireUser()` in `src/lib/auth.ts`). Confirming or cancelling another user's hold/booking returns `403 Forbidden`. |
| **G5** | **Books reconcile** | `total_capacity = available_seats + SUM(ACTIVE holds) + SUM(CONFIRMED bookings)` holds after every commit. Cancellations lock rows with `SELECT ... FOR UPDATE` and verify state before restoring seats. |

---

## Tech Stack

* **Framework:** Next.js 15 (App Router) + TypeScript
* **Database:** PostgreSQL (`pg` raw SQL with explicit `withTransaction` wrapper)
* **Auth:** `bcryptjs` password hashing + `jose` HS256 JWT in `HttpOnly`, `SameSite=Lax` cookie (`session_token`)
* **Testing:** Node.js built-in test runner (`node --test` via `tsx`) against an isolated test database (`saveslot_test`)

---

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure environment variables:**
   Copy `.env.example` to `.env`:
   ```env
   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/saveslot_dev
   TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/saveslot_test
   JWT_SECRET=replace-with-a-long-random-secret-at-least-32-chars
   CRON_SECRET=replace-with-optional-cron-secret
   ```

3. **Create databases & run migrations:**
   (Or run `docker compose up -d` to start PostgreSQL 16.)
   ```bash
   npm run db:migrate
   npm run db:migrate:test
   npm run db:seed
   ```

4. **Run the development server:**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

   **Seeded Demo Accounts** (password: `DemoPass123!`):
   * `alice@saveslot.dev`
   * `bob@saveslot.dev`
   * `organizer@saveslot.dev`

---

## Running Tests

All three suites run against `TEST_DATABASE_URL` (`saveslot_test`), which is verified by name before running `TRUNCATE ... CASCADE`:

```bash
npm run typecheck        # TypeScript strict check
npm run test:schema      # S1-S6: PostgreSQL CHECK & UNIQUE constraint tests
npm run test:concurrency # G1-G5: 30x parallel hold race, expiry, 10x confirm race, auth, reconciliation
npm run test:api         # T1-T12: Auth tokens, validation, 403/404/409/410 boundary checks
npm test                 # Run all suites
```

---

## Deploying to Vercel + Neon

1. Push the repository to GitHub (keep it **private** until the deadline).
2. Create a **Vercel** project from the GitHub repo and attach **Neon Serverless Postgres** via Vercel Storage (which sets `DATABASE_URL`).
3. Set `JWT_SECRET` and `CRON_SECRET` in Vercel Environment Variables.
4. Run migrations once against the production `DATABASE_URL`:
   ```bash
   DATABASE_URL="<neon-connection-string>" npm run db:migrate
   ```
5. Optionally seed demo events:
   ```bash
   DATABASE_URL="<neon-connection-string>" npm run db:seed
   ```

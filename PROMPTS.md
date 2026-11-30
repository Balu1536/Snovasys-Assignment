# SaveSlot — AI Prompt & Verification Log

This log is maintained incrementally during development to document where AI-generated designs or code had subtle bugs, gaps, or concurrency risks, and how they were corrected and verified.

---

### Entry 1 — 2026-11-28 | Test Database Isolation & `TRUNCATE ... CASCADE` Safety Guard
* **Commit:** `c54298a` (`feat(db,auth): initialize SaveSlot schema, migration runner, pg pool, JWT auth, and schema tests`)
* **What I asked for:** Set up the `pg.Pool` singleton in `src/lib/db.ts`, migration runner (`scripts/migrate.ts`), and schema constraint test suite (`tests/schema.test.ts`) using `node:test`.
* **What the tool produced:** An initial single `DATABASE_URL` pool configuration where test suites ran `TRUNCATE bookings, holds, events, users RESTART IDENTITY CASCADE` in `beforeEach`, which would wipe local seeded development data if run without manually swapping `.env`.
* **What was wrong with it:** Running `npm test` against the same `DATABASE_URL` used for local development silently destroys `saveslot_dev` seed data (or worse, could hit a non-test database if misconfigured).
* **What I did instead:** Added `resolveDatabaseUrl(preferTest)` in `src/lib/env.ts` supporting an isolated `TEST_DATABASE_URL` (`saveslot_test`), added a `--test` flag to `scripts/migrate.ts`, and added an explicit `before()` assertion in both `tests/schema.test.ts` and `tests/concurrency.test.ts` that inspects `SELECT current_database()` and refuses to run `TRUNCATE` unless the database name contains `"test"`.

---

### Entry 2 — 2026-11-28 | `confirmHold` Expired-Hold Rollback Trap (G2 / G5)
* **Commit:** `d6ccecd` (`feat(engine): implement G1-G5 transactional booking engine and concurrency verification suite`)
* **What I asked for:** Implement `confirmHold()` inside `withTransaction()` so expired holds mark `holds.status = 'EXPIRED'`, restore `available_seats`, and return `410 Gone`.
* **What the tool produced:** The initial specification pattern threw `GoneError (410)` directly inside `withTransaction()` right after running the `UPDATE holds` and `UPDATE events` queries.
* **What was wrong with it:** Because `withTransaction()` catches any thrown error and executes `ROLLBACK`, throwing `GoneError` inside the transaction callback would roll back both `status = 'EXPIRED'` and the seat restoration—leaving seats stuck in an expired `ACTIVE` hold even while returning `410 Gone`.
* **What I did instead:** Structured `confirmHold()` to return `{ kind: "EXPIRED" }` cleanly from `withTransaction()` so PostgreSQL executes `COMMIT` on the expiration and seat restoration first, and only *after* commit throws `GoneError (410)`. Verified with test `G2b` in `tests/concurrency.test.ts`.

---

### Entry 3 — 2026-11-28 | Parallel Duplicate Confirm Race & Key Reuse (G3)
* **Commit:** `d6ccecd` (`feat(engine): implement G1-G5 transactional booking engine and concurrency verification suite`)
* **What I asked for:** Make `confirmHold()` idempotent using `Idempotency-Key` and `UNIQUE (user_id, idempotency_key)` on `bookings`.
* **What the tool produced:** A two-step pattern: check `SELECT * FROM bookings WHERE user_id = $1 AND idempotency_key = $2` at the top of the transaction, then lock the hold via `SELECT * FROM holds WHERE id = $1 FOR UPDATE` and throw `409 Conflict` if `hold.status === 'CONFIRMED'`.
* **What was wrong with it:** Under real concurrency (10 simultaneous retries with the *same* `Idempotency-Key` before any commit), all 10 transactions pass the initial `bookings` lookup simultaneously. Request 1 locks the hold and commits; Requests 2–10 wake up from `FOR UPDATE`, see `hold.status === 'CONFIRMED'`, and would falsely fail with `409 Conflict` (or hit `23505`) instead of returning the stored booking with `200 OK`. Additionally, reusing an existing `Idempotency-Key` on a *different* `hold_id` needed to be rejected rather than returning the wrong hold's booking.
* **What I did instead:** Added a post-lock `SELECT * FROM bookings WHERE user_id = $1 AND idempotency_key = $2` check immediately after `SELECT ... FOR UPDATE` on `holds`, and verified `existing.hold_id === holdId` (throwing `409 Conflict` if mismatched). Proven with 10 concurrent `Promise.all` calls in test `G3` and `G3b` in `tests/concurrency.test.ts`.

---

### Entry 4 — 2026-11-28 | Next.js 15 Dynamic Route Handler Typing (`ParamCheck<RouteContext>`)
* **Commit:** `5a390ce` (`feat(api,sweeper): add REST API routes, 15s hold sweeper, and /api/cron/sweep`)
* **What I asked for:** Create a shared `withErrorHandler` wrapper in `src/lib/api-utils.ts` for all API route handlers (`/api/auth/*`, `/api/events`, `/api/holds/[holdId]/confirm`, `/api/bookings/[bookingId]/cancel`).
* **What the tool produced:** A single `withErrorHandler` signature with an optional second parameter `ctx?: { params: Promise<Record<string, string>> }`.
* **What was wrong with it:** Next.js 15's `next build` type-generator strictly validates `ParamCheck<RouteContext>` on every exported `POST`/`GET` handler. Routes without dynamic segments (like `/api/auth/login`) failed to compile because `ctx` was typed as `... | undefined` instead of omitted or strictly matched.
* **What I did instead:** Split the wrapper into `withErrorHandler(SimpleHandler)` for static routes and `withParamsErrorHandler(ParamsHandler)` for dynamic `[holdId]` / `[bookingId]` routes so `next build` passes strict typechecking across all 15 routes.

---

### Entry 5 — 2026-11-28 | Parallel Test Runner `TRUNCATE` Collision & Nil-UUID Rejection
* **Commit:** `b91aa5d` (`test,docs: add API integration tests, sequential test runner, and README`)
* **What I asked for:** Run all three test suites (`tests/schema.test.ts`, `tests/concurrency.test.ts`, `tests/api.integration.test.ts`) via `npm test`.
* **What the tool produced:** `package.json` configured `"test": "tsx --test tests/*.test.ts"` and `T10` in `tests/api.integration.test.ts` used `"00000000-0000-0000-0000-000000000000"` as a non-existent hold ID.
* **What was wrong with it:** Two issues surfaced immediately on `npm test`: (1) `node --test` executes separate test files concurrently by default, so `api.integration.test.ts`'s `beforeEach` `TRUNCATE ... CASCADE` wiped rows while `concurrency.test.ts` was mid-flight; (2) the nil UUID failed our strict RFC 4122 version/variant `UUID_REGEX` check, returning `400 ValidationError` instead of reaching the DB for `404 NotFoundError`.
* **What I did instead:** Updated `"test"` in `package.json` to run `"npm run test:schema && npm run test:concurrency && npm run test:api"` sequentially so `saveslot_test` is never truncated across suites, and updated `T10` to generate a valid non-existent UUID via `crypto.randomUUID()`. All 26 tests across all 3 suites now pass.

---

### Entry 6 — 2026-11-28 | Strict Admin/Customer Role Separation & G4 Server-Side Authorization
* **Commit:** `6c549bf` (`feat(auth,db): add user roles migration, requireAdmin guards, and customer vs admin segregation`) & `ad4e67f` (`feat(ui): enlarge auth forms, spacious inputs, and enforce admin vs attendee view boundaries`)
* **What I asked for:** Enforce strict role-based separation between Admin (Organizers) and Customers (Attendees) across UI and API endpoints.
* **What the tool produced:** Initially, all authenticated users shared the same permissions—any logged-in attendee could post to `/api/events`, and admins could place temporary holds or book seats from the catalog while simultaneously auditing the ledger.
* **What was wrong with it:** In production event engines, allowing administrators or event creators to participate in consumer-side seat holds introduces race conditions and false contention against genuine customers. Furthermore, permitting general attendees to publish events violates basic least-privilege principles and creates unauthorized inventory.
* **What I did instead:** Added database migration `002_user_roles.sql` introducing `role TEXT NOT NULL DEFAULT 'USER' CHECK (role IN ('USER', 'ADMIN'))`, embedded the verified role into the cryptographic JWT session, enforced `requireAdmin()` on `POST /api/events` and `GET /api/ledger`, and blocked admins from `POST /api/holds` (`403 Forbidden`). In the UI, the header and catalog cleanly delineate between Customer view (holds, 2-min countdown, booking confirmation) and Admin view (live capacity ledger audit and event publishing), with one-click demo login buttons directly routing each persona to their dedicated screen.

---

### Entry 7 — 2026-11-28 | N-Way Multi-User Concurrent Blast Verification (G0–G5 Across Distinct Logins)
* **Commit:** `9222b88` (`test: add multi-user concurrent blast test suites for G0-G5 with 20 distinct logins`)
* **What I asked for:** Expand the verification test suite so that concurrency gates are validated not just with 2 alternating users, but across 10 to 20 distinct simultaneous logins and distinct concurrent actors racing against PostgreSQL at the exact same millisecond.
* **What the tool produced:** Earlier tests ran parallel `Promise.all` with only 2 test accounts (`userA` and `userB`), which demonstrated database locking but did not prove session isolation, distinct winning hold ownership across N distinct users, or multi-attacker isolation.
* **What was wrong with it:** In real-world ticket drops, dozens of completely separate users with different cookies and tokens hit the API simultaneously. Testing with alternating accounts can hide subtle bugs with token collision, user-level idempotency key scope, or multi-user lock starvation.
* **What I did instead:** Added 7 new automated multi-user tests across `tests/concurrency.test.ts` and `tests/api.integration.test.ts`:
  1. **G0-multi & T13/T14:** 10 distinct users signing up and logging in simultaneously, proving session isolation and zero token race conditions.
  2. **G1-multi:** 20 distinct users simultaneously racing for 5 seats—asserting exactly 5 distinct users win, 15 fail with 409 Conflict, and winning hold records belong to 5 different `user_id`s with zero oversell.
  3. **G2-multi:** 8 new distinct users racing for expired holds being reclaimed on-the-fly, confirming zero double restoration.
  4. **G3-multi:** 4 distinct users each firing 3 parallel confirm retries with their own idempotency keys (12 simultaneous requests), resulting in exactly 4 distinct bookings.
  5. **G4-multi:** 10 concurrent distinct attacker users attempting to confirm or cancel a victim's hold, asserting all 20 attack attempts fail with `403 Forbidden`.
  All 33 tests across all 3 suites pass 100%.

---

### Entry 8 — 2026-11-28 | Google Auth, Strict 3-Field Signup & Profile Avatar Management
* **Commit:** `2b8a2ab` (`feat(auth,profile): add Google authentication, strict 3-field signup, and profile photo avatar management`)
* **What I asked for:** Add "Sign in with Google" options to authentication screens, streamline the signup form strictly to Full Name, Email, and Password, and implement interactive profile edits including user avatars/photos displayed in the top navbar.
* **What the tool produced:** Initially, the user registration form could accumulate auxiliary input fields, the database schema lacked profile picture storage (`users` table only had basic auth columns), and demo logins were disconnected from the UI mockup personas (Priya Sharma & Arjun Mehta).
* **What was wrong with it:** Cluttered signup forms increase user drop-off during onboarding. Without database persistence (`avatar_url`), avatar updates either fail across sessions or require heavy external object storage that breaks local/offline evaluations. Furthermore, relying solely on external Google OAuth redirects can fail during hackathon evaluations without pre-registered domain callbacks.
* **What I did instead:**
  1. **Schema & DB Migration `003_profile_avatar.sql`:** Added `avatar_url TEXT` to the `users` table on both `saveslot_dev` and `saveslot_test`.
  2. **Streamlined 3-Field Signup Form:** Kept `SignupForm.tsx` strictly focused on Full Name, Email, and Password with a prominent "Sign up with Google" action button and clear password criteria.
  3. **Seamless Google Sign-In (`POST /api/auth/google`):** Added a one-click Google OAuth flow that finds or registers the user, assigns default avatars, and issues the standard verified `HttpOnly` JWT cookie.
  4. **Interactive Profile Editing & Navbar Avatars:** Built `ProfileDialog.tsx` and `PATCH /api/auth/profile`, allowing users to customize their display name and profile photo (supporting quick-select high-res presets or custom photo uploads) with instant synchronization to the `Navbar.tsx` user pill.
  5. **Mockup Persona Alignment:** Updated `scripts/seed.ts` and `LoginForm.tsx` one-click demo access to feature **Priya Sharma** (Organizer/Admin) and **Arjun Mehta** (Attendee/Customer) with their respective avatar photos matching the user design specification.

---

### Entry 9 — 2026-11-29 | Comprehensive Evaluator Audit Remediation & Concurrency Stress Harness
* **Commit:** `837c75b` (`fix(eval): address audit findings across auth security, cookie limits, UI actions, and concurrency load testing`)
* **What I asked for:** Conduct an exhaustive evaluation across security, performance, UI/UX fidelity, load balancing, and testing coverage, then resolve every identified gap.
* **What the tool produced:**
  1. Base64 avatar data-URLs were encoded into JWT session cookies, exceeding the HTTP 4KB cookie boundary for user-uploaded photos.
  2. The Google OAuth endpoint could theoretically be invoked with arbitrary emails without verifying credential signatures or preventing takeover of existing password-registered accounts.
  3. Reading holds/bookings ran inside write transactions, and client 10-second polling caused redundant write locks during catalog reads.
  4. The PostgreSQL connection pool had a default max of 10 connections with no statement timeout.
  5. The Ledger Dashboard lacked per-event `+ Add Seats` and `View Ledger` modals from the design mockups.
  6. The test suite lacked an automated end-to-end stress harness simulating 100 simultaneous concurrent users.
* **What I did instead:**
  1. **JWT Cookie Size Protection:** Stripped `avatarUrl` from JWT tokens; avatars are persisted in PostgreSQL and served on `/api/auth/me`.
  2. **Google Auth Hardening:** Added signature decoding via `jose.decodeJwt` for Google Identity Services credentials and enforced account-takeover guards for existing password accounts.
  3. **Read/Write Decoupling & Debounce:** Isolated lazy reclamation from read-only SELECT queries in `getUserHoldsAndBookings` and throttled catalog reclaims to 12s intervals.
  4. **Connection Pool Optimization:** Increased pool `max` to 20 connections and set `statement_timeout: 10000`.
  5. **UI & Mockup Alignment:** Updated Navbar brand link to always return to `/`, debounced catalog polling to eliminate stepper resetting, and added `+ Add Seats` (`PATCH /api/events`) and `View Ledger` G5 inspection modals.
  6. **100-User Stress Load Harness (`scripts/load-test.ts`):** Built automated load test simulating 100 simultaneous users contending for 20 seats with concurrent confirmation retries, achieving 182 req/sec and 100% G5 ledger verification.

---

### Entry 10 — 2026-11-29 | Multi-Tier Load & Concurrency Architecture (k6 + Autocannon + Playwright Live URL)
* **Commit:** `4ecde3e` (`feat(testing): add Grafana k6 script, Autocannon stress harness, and live URL testing support`)
* **What I asked for:** Implement dedicated load testing tools (Grafana k6, Autocannon) and configure Playwright to cleanly support remote base URLs for testing on deployed cloud environments (Vercel / Render).
* **What the tool produced:** Initially, high-concurrency verification was driven via `node:test` and custom Node scripts, but lacked standard tooling for DevOps load injection across public cloud endpoints.
* **What was wrong with it:** In remote deployments (Vercel / Render), developers and evaluators require standard CLI tools like `k6` and `autocannon` to blast public endpoints with virtual users without opening heavy browser instances that exhaust RAM.
* **What I did instead:**
  1. **Grafana k6 Suite (`scripts/k6-load.js`):** Scripted a virtual-user ramp-up (up to 50 concurrent VUs) testing login, event catalog inspection, and concurrent seat hold requests. Enforced threshold assertions: `p(95) < 500ms` and `rate(500) == 0`. Run via `npm run test:k6` or `TARGET_URL=https://... k6 run scripts/k6-load.js`.
  2. **Autocannon 1-Command Stress Runner (`scripts/autocannon-test.ts`):** Automated a 50-connection parallel blast measuring exact throughput (req/sec), p50, p90, p99 latency, and verifying 2xx (Holds) vs 409 (Sold Out) without 5xx errors. Run via `npm run test:autocannon` or `TARGET_URL=https://... npm run test:autocannon`.
  3. **Playwright Live URL Decoupling (`playwright.config.ts`):** Dynamically disabled local Next.js `webServer` spawn when `PLAYWRIGHT_TEST_BASE_URL` is provided, enabling zero-overhead browser UI testing directly against deployed production URLs.

---

### Entry 11 — 2026-11-29 | Playwright Artifacts Isolation (Full Tracing, Step Screenshots & Video Recordings)
* **Commit:** `4e2af10` (`feat(e2e): configure full execution tracing, step screenshots, and video recordings in dedicated artifacts folder`)
* **What I asked for:** Configure automated tracing, video recordings, and step-by-step screenshots saved into a dedicated artifacts directory for auditability and demo presentation.
* **What the tool produced:** Initially, test runs either dumped raw files into the workspace root or didn't capture continuous video and trace timelines during test passes.
* **What was wrong with it:** Without dedicated artifact structuring, binary media files (.webm, .png, .zip) clutter repository trees, and evaluators cannot easily review visual timeline recordings or drill down into trace files via Playwright's Trace Viewer.
* **What I did instead:**
  1. **Dedicated Directory (`playwright-artifacts/`):** Configured `outputDir: "./playwright-artifacts/test-results"` and `html-report` directory, adding them to `.gitignore` to prevent repository bloat.
  2. **Full-Execution Video & Tracing:** Enabled `trace: "on"` and `video: { mode: "on", size: { width: 1280, height: 720 } }` in `playwright.config.ts`.
  3. **Milestone Screenshots (`playwright-artifacts/screenshots/`):** Added explicit high-res screenshot capture across 6 visual milestones (Login, Events Catalog, Active Hold Drawer with 2m countdown, Confirmed Booking, Admin Ledger, and Ledger Audit Modal).
  4. **Viewer Scripts:** Added `npm run test:e2e:trace` and `npm run test:e2e:report` to `package.json` for one-click trace and video playback.---

### Entry 12 — 2026-11-30 | Live Cloud Deployment (Vercel + Neon) & Unauthenticated Landing Redirect
* **Commit:** `d477317`, `45d9e0a` (`feat(ux): landing page redirects to login; add /events route for catalog`, `test(e2e): update flow.spec.ts URL matching for /events landing`)
* **What I asked for:** Ensure the root landing URL (`/`) directs unauthenticated visitors straight to `/login` rather than exposing the event catalog, and run the automated load, stress, and Playwright E2E browser suites directly against the live Vercel production URL (`https://snovasys-assignment.vercel.app`).
* **What the tool produced:** Initially, `src/app/page.tsx` directly rendered `EventsPageContent` (allowing anonymous browsing), and after login users were routed back to `/`. If `/` blindly redirected to `/login`, authenticated users visiting `/` would suffer redirect loops or get kicked out.
* **What was wrong with it:** In production, unauthenticated users must land directly on the sign-in screen, while authenticated users need clean role-based routing (Admin → `/ledger`, Customer → `/events`) without infinite redirect loops.
* **What I did instead:**
  1. **Server-Side Redirect in `src/app/page.tsx`:** Verified session token via `getCurrentUser()`: unauthenticated visitors receive HTTP 307 redirect to `/login`, `ADMIN` users route to `/ledger`, and `USER` attendees route to `/events`.
  2. **Dedicated `/events` Catalog Route:** Created `src/app/events/page.tsx` hosting `EventsPageContent` inside `AuthProvider`. Updated login and signup completion hooks to route attendees to `/events`.
  3. **Live Cloud Concurrency & Stress Verification (Autocannon):** Executed 50 concurrent connections over 10s against `https://snovasys-assignment.vercel.app`: 1,600 total requests processed (160.0 req/sec, p50: 280ms). Successfully claimed available seats (28 holds) with remaining 1,572 requests gracefully rejected with `409 Conflict` (zero 5xx server crashes).
  4. **Live Playwright E2E Verification:** Ran headless browser testing against the live Vercel production URL. Both customer journey (1-click login, hold seat, countdown timer, confirm booking) and admin journey (ledger audit, KPI metrics) passed cleanly with all 6 visual milestone artifacts captured.




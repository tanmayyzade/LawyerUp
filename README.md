# LawyerUp

Find a lawyer nearby, compare consultation fees, and book a video, phone or in-person consultation.
**Milestone 1** is a full-stack core with a real PostgreSQL backend. Mumbai is the live demo city, and the data model is ready for other Indian cities.

> This is a development build. Payments, OTP and identity checks use simulated providers by default. Don't enter real Aadhaar numbers or confidential case documents.

## Quick start (macOS)

```bash
cd ~/Documents/LawyerUp
./scripts/setup-mac.sh      # one-time: Postgres, .env, packages, schema, demo data, tests
npm run dev                 # http://localhost:4173
```

The setup script installs PostgreSQL 16 with Homebrew if `psql` isn't found. If there's no Homebrew, it uses Docker. To force Docker, run `USE_DOCKER=1 ./scripts/setup-mac.sh`.

**Demo logins** (password `Demo@1234`):

| Role | Email |
|---|---|
| Client | client@lawyerup.dev |
| Lawyer | lawyer@lawyerup.dev |
| Admin | admin@lawyerup.dev |

In development, the sign-up OTP is shown on screen and printed in the server log, because no SMS is sent.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start with auto-reload. Migrations run on start. |
| `npm start` | Start without auto-reload. |
| `npm test` | Run the 34 API tests against `TEST_DATABASE_URL`. The test database is wiped on every run. |
| `npm run db:migrate` | Apply new SQL migrations from `db/migrations/`. |
| `npm run db:reset` | Drop everything, re-migrate and re-seed the demo data. |

## What's in Milestone 1

| Requirement | Where |
|---|---|
| PostgreSQL for users, lawyer credentials, availability, bookings, payments, messages | `db/migrations/001_init.sql` |
| Server-side auth & authorisation (client / lawyer / admin) | `src/lib/auth.js`: scrypt passwords, JWT in an httpOnly SameSite cookie, role guards. Bookings are scoped per row. |
| Location search with real radius results | `GET /api/lawyers`: bounding box, then great-circle (Haversine) distance in SQL, sorted and filtered |
| Bookings that can't overlap | Postgres `EXCLUDE USING gist` constraints for each lawyer and each client. Unpaid holds expire after 10 minutes. |
| Providers swapped through environment variables | `src/providers/`: payments (mock / Razorpay), OTP (console / MSG91), KYC (sandbox), video (Jitsi) |
| Automated tests | `test/`: booking conflicts (including concurrent requests), cancellation and refunds, authorisation, every payment state, search |

**User flows**

- **Client:** search by area or "Near me" → filter → compare up to 3 lawyers → pick a slot → pay (with retry) → confirmation and meeting link → chat → cancel or review.
- **Lawyer:** register (stays hidden until verified) → workspace with stats, weekly hours, days off and profile editing → mark consultations complete.
- **Admin:** queue to verify or reject Bar Council enrolments. Every decision goes to the audit log.

### Booking & payment lifecycle

```
pending_payment ──(payment captured)──▶ confirmed ──(lawyer marks done)──▶ completed
      │  └─(hold expires)──▶ expired ──(late payment, slot still free)──▶ confirmed
      │                         └────(late payment, slot taken)──▶ auto full refund
      └─(cancel)──▶ cancelled                    confirmed ──(cancel)──▶ cancelled + refund
```

**Rescheduling:** the client or the lawyer can move a confirmed consultation to another open slot. The move happens in one transaction, with no refund and no new payment, and the database still prevents overlaps. A client can do this up to 2 times (`MAX_CLIENT_RESCHEDULES`) and only up to 4 hours before the start; a lawyer can do it any time before the start. Each booking can also be downloaded as an `.ics` calendar invite with reminders 24 hours and 15 minutes before.

**Refund policy:** if the client cancels at least `FREE_CANCEL_HOURS` (4) hours before the start, they get 100% back. Later than that, they get 50%. If the lawyer cancels, the client always gets 100%.
**Fees:** lawyer fee + `PLATFORM_FEE_BPS` (10%) service fee, charged as one order. All amounts are stored in paise.

## Going live with real providers

1. **Razorpay:** set `PAYMENT_PROVIDER=razorpay` and add your keys to `.env`. In the Razorpay dashboard, add a webhook pointing to `https://<your-domain>/api/payments/webhook/razorpay` for the events `payment.captured`, `payment.failed` and `order.paid`. Use the same webhook secret in both places.
2. **OTP:** set `OTP_PROVIDER=msg91` with an approved DLT template.
3. **Identity (KYC):** integrate a UIDAI-licensed AUA/KUA partner or DigiLocker in `src/providers/kyc.js`. Store only the partner's reference token. Any Aadhaar data must live in an Aadhaar Data Vault and never in this database.
4. **Video:** replace the Jitsi rooms with a provider that issues expiring, per-participant tokens (e.g. 100ms, Daily, Twilio).
5. **Production:** set `NODE_ENV=production` and a strong `JWT_SECRET`, run behind HTTPS (cookies become `Secure`), and move the in-memory rate limiter to Redis.

## Live demo (Render)

`render.yaml` is a Render Blueprint for a free Node web service backed by a Neon PostgreSQL database. In the Render dashboard, choose **New → Blueprint** and select this repository. Render builds the app, runs the migrations on start, and loads the Mumbai demo data.

The blueprint sets `DEMO_MODE=true`, which keeps these on in production so visitors can try every flow:

- simulated payments
- the on-screen sign-up code
- sample data: loaded once into an empty database. After that, the demo lawyer's diary is topped up with new future bookings. Nothing is ever deleted, so real sign-ups and bookings persist.

Turn `DEMO_MODE` off before using real providers or real data.

The free Render web service has limits:

- The web service sleeps after about 15 minutes without visitors, and the first request after that takes about a minute.
- Use Neon for the database: Render's free PostgreSQL expires after 30 days.

## Sign in with Google (free)

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project.
2. Set up **Google Auth Platform → Branding**:
   - App name: LawyerUp
   - Support email: your own address
   - Audience: **External**
3. Choose **Publish app**. The `openid`, `email` and `profile` scopes don't need Google's review.
4. Create an OAuth client: **Clients → Create client → Web application**, with these authorized redirect URIs:
   - `https://lawyerup-sewl.onrender.com/api/auth/google/callback`
   - `http://localhost:4173/api/auth/google/callback`
5. In Render, open the service, go to **Environment**, and set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. For local use, put them in `.env`.

How sign-in works:

- New Google users get a client account and are asked once for their mobile number before booking.
- If an existing account has the same verified email, Google sign-in is linked to it.
- The server handles the whole flow (authorization code + PKCE), so tokens never reach the browser.

## Free database (Neon)

[Neon](https://neon.tech) has a free plan with no time limit. The Render Blueprint already expects Neon; it does not create a Render PostgreSQL database.

1. Create a Neon project in the **AWS Asia Pacific (Singapore)** region.
2. Copy its connection string. It looks like `postgresql://…neon.tech/neondb?sslmode=require`.
3. Set it as `DATABASE_URL` on the Render service.

On first start, LawyerUp creates the tables and loads the demo data.

## Adding a city

Set `is_live = true` on a row in `cities`, add its `localities` with their coordinates, and onboard lawyers there. Search, slots and booking don't need any changes. Everything runs on IST.

## Project layout

```
db/migrations/      SQL schema (applied in order, tracked in schema_migrations)
src/
  app.js            Express app, security headers, error handling
  server.js         Entry point: migrate, listen, sweep expired holds every minute
  config.js         All settings from environment variables
  routes/           auth, public (search/profile/slots), bookings (+chat, reviews), payments, workspace (lawyer/admin)
  services/         availability (slot generation), bookings (create/cancel/complete, payment state machine)
  providers/        payments, otp, kyc, video
  db/               pool, migrate, seed
public/             Frontend (no build step): index.html, app.js, styles.css
test/               node:test + supertest
scripts/            setup-mac.sh, docker-init.sql
```

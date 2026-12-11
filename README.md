# GarmentLine — Server

Garment factory production tracking API for Bangladesh RMG factories: hourly
production per sewing line, SMV-based line efficiency, defect/DHU and rework
tracking, worker attendance, downtime, and shipment-deadline risk prediction
with an AI explanation layer (Groq → Gemini → rule-based fallback).

**Stack:** Express + TypeScript + Prisma + MongoDB, JWT auth with role-based
access (OWNER, MANAGER, SUPERVISOR, QC, HR, MERCHANDISER).

## Run it (demo, no database needed)

```bash
npm install
npm run dev        # tsx watch, http://localhost:5000
# or production-style:
npm run build && npm start
```

Without `DATABASE_URL` the server runs on a **seeded in-memory demo store**
(Demo Garments Ltd, Gazipur — 6 lines, 3 buyers, 5 styles/orders, 14 days of
hourly production, attendance, defects, downtime). Data resets on restart.
`GET /api/health` reports `"mode": "demo-memory"` or `"mode": "prisma"`.

## Run with MongoDB (Prisma)

1. Copy `.env.example` to `.env` and set a real `DATABASE_URL`
   (MongoDB Atlas). Never commit `.env`.
2. `npm run prisma:generate`
3. `npm run prisma:push` (creates collections/indexes)
4. `npm run build && npm start`

On first connect to an empty database the demo data is seeded automatically.
If Prisma cannot connect, the server falls back to demo-memory mode and logs
a warning (it never logs the connection string).

> Honest status: the demo-memory mode is tested end-to-end (see below). The
> Prisma/MongoDB path uses the same generic resource layer and schema, but
> must be verified against a real Atlas database before claiming it live.
> Note the seed uses dates relative to seed time; a long-lived database will
> show ageing demo dates — re-seed or enter real data for a fresh demo.

## Demo logins

| Role | Email | Password |
|---|---|---|
| OWNER | owner@garmentline.demo | Owner123! |
| MANAGER | manager@garmentline.demo | Manager123! |
| SUPERVISOR | supervisor@garmentline.demo | Super123! |
| QC | qc@garmentline.demo | Qc12345! |
| HR | hr@garmentline.demo | Hr12345! |
| MERCHANDISER | merch@garmentline.demo | Merch123! |

These are public demo credentials for portfolio/interview use. Remove or
change them before any real factory use, and set a strong `JWT_SECRET`.

## API overview

All routes except `/`, `/api/health` and `/api/auth/login` need
`Authorization: Bearer <token>`.

| Method | Route | Notes |
|---|---|---|
| GET | `/api/health` | status + store mode |
| POST | `/api/auth/login` | `{ email, password }` → JWT + user |
| GET | `/api/auth/me` | current user |
| GET | `/api/dashboard/summary?date=YYYY-MM-DD` | efficiency (SMV formula), line ranking, today production vs target, DHU, attendance, defect Pareto, orders at risk, 7-day trend |
| GET | `/api/shipment-risk` | risk for every order, worst first |
| GET | `/api/orders/:id/risk` | remaining, avg daily, days needed/left, ON_TRACK / AT_RISK / CRITICAL, suggested action |
| POST/GET | `/api/orders/:id/risk/explain` | AI explanation; body/query `language=en\|banglish`; returns `source: groq\|gemini\|rule-based` |
| GET | `/api/reports/daily?date=` | daily production/quality/attendance report |
| GET | `/api/reports/weekly` | last 7 recorded days + averages |
| GET | `/api/reports/buyer` | buyer-wise order progress and risk |
| GET | `/api/defects/summary` | DHU today, defect Pareto, rework pending, per-line DHU |
| CRUD | `/api/factories` `/api/users` `/api/buyers` `/api/styles` `/api/orders` `/api/lines` `/api/workers` `/api/production` `/api/attendance` `/api/defects` `/api/downtime` | GET list (exact-match filters + `limit`/`offset`), GET `:id`, POST, PATCH/PUT `:id`, DELETE `:id` (OWNER/MANAGER) |
| POST | `/api/production/hourly` | alias for hourly production entry |
| POST | `/api/attendance/bulk` | `{ entries: [...] }` for a whole line/day |

Write permissions: OWNER/MANAGER can write everything; SUPERVISOR writes
production/defects/downtime/attendance; QC writes defects; HR writes
workers/attendance; MERCHANDISER writes buyers/styles/orders; only OWNER
writes factories/users.

### Key formulas

- **Line efficiency %** = (produced pieces × SMV) ÷ (workers × working minutes) × 100
- **DHU** = (defect quantity ÷ checked quantity) × 100
- **Shipment risk:** days needed = remaining ÷ average daily production
  (last 7 recorded days); ratio vs days left ≤ 0.85 → ON_TRACK,
  ≤ 1.15 → AT_RISK, otherwise CRITICAL. Suggested action estimates extra
  operators / overtime hours needed to recover.

### AI explanation (optional)

Set `GROQ_API_KEY` and/or `GEMINI_API_KEY` in the environment. Groq is tried
first, then Gemini, then a rule-based explanation — the endpoint always
works, and the risk numbers are always rule-based (AI only explains them).
Keys are read from env only, never hardcoded or logged.

## Deploy to Vercel (serverless)

`vercel.json` builds with `tsc` (`npm run build` → `dist/`) and rewrites all
traffic to `api/index.js`, which re-exports the compiled Express app.
Set env vars in Vercel: `DATABASE_URL` (optional), `JWT_SECRET`,
`CORS_ORIGIN`, and optionally the AI keys. Without `DATABASE_URL` each
serverless instance uses its own demo-memory seed (fine for demo, not for
real data).

## Project structure

```
src/app.ts        Express app: CORS, JWT auth, routes, role checks
src/server.ts     Local entry point (app.listen)
src/store.ts      Data layer: Prisma if DATABASE_URL works, else demo-memory
src/seed.ts       Deterministic demo seed + password hashing
src/analytics.ts  Efficiency/DHU, dashboard, shipment risk, reports
src/ai.ts         Groq -> Gemini -> rule-based risk explanation
prisma/schema.prisma   MongoDB schema (provider = "mongodb")
api/index.js      Vercel serverless entry (requires dist/app)
vercel.json       Vercel build + rewrite config
```

Live demo API: https://garmentline-server.vercel.app/api/health (demo-memory seed; set DATABASE_URL for persistent MongoDB)

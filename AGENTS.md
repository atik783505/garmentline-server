# AGENTS.md — GarmentLine Server

Express + TypeScript + Prisma (MongoDB) API for garment factory production
tracking. Read `README.md` first for API, demo logins, formulas, and honest
status.

## Rules for agents working here

- **Demo-memory fallback is a feature, not a bug.** Without `DATABASE_URL`
  (or if Prisma fails) the server must still boot and serve the seeded demo
  data. Never make boot depend on a database. `/api/health` reports the mode.
- **Never hardcode or commit secrets.** `DATABASE_URL`, `JWT_SECRET`,
  `GROQ_API_KEY`, `GEMINI_API_KEY` come from env only (`.env.example` shows
  names). Never log connection strings or keys. Demo login passwords in the
  README/seed are intentional public demo credentials.
- **Risk numbers are rule-based** (`src/analytics.ts`); AI (`src/ai.ts`) only
  explains them, Groq → Gemini → rule-based, always with fallback.
- **Keep the generic resource layer generic.** New fields go in
  `prisma/schema.prisma` AND `RESOURCE_FIELDS` in `src/store.ts` AND seed
  data if demo-visible. Relations are plain string foreign keys
  (`factoryId` on every record for multi-tenancy) — do not add Prisma
  relations without updating the memory store to match.
- **Seed stays deterministic and relative-dated** (`src/seed.ts`): hoodie
  order CRITICAL, denim AT_RISK, skip stitch dominant on Line 3. If you
  change quantities/SMV/efficiencies, re-check those three demo stories via
  `/api/shipment-risk` and `/api/dashboard/summary`.
- **Vercel:** build is `tsc` → `dist/`, `api/index.js` requires `dist/app`.
  Keep `src/app.ts` exporting the app without calling `listen`
  (`src/server.ts` is the local entry).
- **Verify before claiming:** `npm run build`, boot the server, and curl
  `/api/health`, login, `/api/dashboard/summary`, `/api/shipment-risk`.
  State clearly whether Prisma/MongoDB was actually tested or only
  demo-memory mode.

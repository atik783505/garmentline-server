import crypto from "crypto";
import { buildSeed, Rec, SeedData } from "./seed";

/**
 * Data layer with two modes:
 *  - "prisma":      DATABASE_URL is set and Prisma connects. Generic CRUD goes
 *                   through Prisma delegates; an empty DB is seeded once.
 *  - "demo-memory": no DATABASE_URL, or Prisma fails to connect/generate.
 *                   Seeded in-memory store so the API always runs for demo.
 * The mode is reported by /api/health. Memory data resets on restart.
 */

export type ResourceName = keyof SeedData;

export const RESOURCE_FIELDS: Record<ResourceName, string[]> = {
  factories: ["name", "location", "address"],
  users: ["factoryId", "name", "email", "passwordHash", "role", "lineId"],
  buyers: ["factoryId", "name", "country", "contact", "email"],
  styles: ["factoryId", "code", "name", "category", "smv", "fabric"],
  orders: ["factoryId", "orderNo", "buyerId", "styleId", "lineId", "quantity", "unitPrice", "currency", "shipmentDate", "startDate", "status", "sizeBreakdown", "colorBreakdown"],
  lines: ["factoryId", "name", "workers", "machines", "supervisor", "currentStyleId", "currentOrderId", "status"],
  workers: ["factoryId", "lineId", "name", "designation", "skillLevel", "phone", "joinedAt", "status"],
  production: ["factoryId", "lineId", "orderId", "styleId", "date", "hour", "producedQty", "targetQty", "workers", "workingMinutes", "enteredBy"],
  attendance: ["factoryId", "workerId", "lineId", "date", "status", "overtimeHours"],
  defects: ["factoryId", "lineId", "orderId", "styleId", "date", "defectType", "defectQty", "checkedQty", "reworkQty", "reworkStatus", "inspector"],
  downtime: ["factoryId", "lineId", "date", "reason", "minutes", "note"],
};

/** Resource name -> Prisma delegate name. */
const DELEGATE: Record<ResourceName, string> = {
  factories: "factory", users: "user", buyers: "buyer", styles: "style",
  orders: "order", lines: "line", workers: "worker",
  production: "productionEntry", attendance: "attendance",
  defects: "defectEntry", downtime: "downtimeEntry",
};

export const RESOURCES = Object.keys(RESOURCE_FIELDS) as ResourceName[];

let mode: "prisma" | "demo-memory" = "demo-memory";
let prisma: any = null;
let memory: SeedData = buildSeed();
let initPromise: Promise<void> | null = null;

export function storeMode() {
  return mode;
}

function pick(resource: ResourceName, input: Rec): Rec {
  const out: Rec = {};
  for (const field of RESOURCE_FIELDS[resource]) {
    if (input[field] !== undefined) out[field] = input[field];
  }
  return out;
}

async function init(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) {
    mode = "demo-memory";
    console.log("[garmentline] No DATABASE_URL - using seeded demo-memory store.");
    return;
  }
  try {
    // Dynamic import so the server still builds/runs when `prisma generate`
    // has not been run (demo-memory mode never touches the Prisma client).
    const clientModule: any = await import("@prisma/client");
    const client = new clientModule.PrismaClient();
    await Promise.race([
      client.$connect(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Prisma connect timeout")), 6000)),
    ]);
    const factoryCount = await client.factory.count();
    if (factoryCount === 0) {
      const seed = buildSeed();
      for (const resource of RESOURCES) {
        const rows = seed[resource].map((r) => ({ id: r.id, ...pick(resource, r) }));
        if (rows.length) await client[DELEGATE[resource]].createMany({ data: rows });
      }
      console.log("[garmentline] Empty database seeded with demo data.");
    }
    prisma = client;
    mode = "prisma";
    console.log("[garmentline] Connected to MongoDB via Prisma.");
  } catch (err: any) {
    // Never log the connection string / credentials.
    console.warn(`[garmentline] Prisma unavailable (${err?.message || "unknown error"}) - falling back to demo-memory store.`);
    prisma = null;
    mode = "demo-memory";
    memory = buildSeed();
  }
}

/** Lazy, once-only init (safe for Vercel serverless cold starts). */
export function ensureInit(): Promise<void> {
  if (!initPromise) initPromise = init();
  return initPromise;
}

export async function list(resource: ResourceName): Promise<Rec[]> {
  await ensureInit();
  if (mode === "prisma") return prisma[DELEGATE[resource]].findMany();
  return memory[resource].map((r) => ({ ...r }));
}

export async function getById(resource: ResourceName, id: string): Promise<Rec | null> {
  await ensureInit();
  if (mode === "prisma") return prisma[DELEGATE[resource]].findUnique({ where: { id } });
  return memory[resource].find((r) => r.id === id) ?? null;
}

export async function create(resource: ResourceName, input: Rec): Promise<Rec> {
  await ensureInit();
  const singular: Record<ResourceName, string> = {
    factories: "factory", users: "user", buyers: "buyer", styles: "style", orders: "order",
    lines: "line", workers: "worker", production: "prod", attendance: "att",
    defects: "def", downtime: "down",
  };
  const data: Rec = { id: input.id || `${singular[resource]}-${crypto.randomUUID().slice(0, 8)}`, ...pick(resource, input) };
  if (!data.factoryId && resource !== "factories") data.factoryId = "factory-demo";
  if (mode === "prisma") return prisma[DELEGATE[resource]].create({ data });
  memory[resource].push(data);
  return { ...data };
}

export async function update(resource: ResourceName, id: string, input: Rec): Promise<Rec | null> {
  await ensureInit();
  const data = pick(resource, input);
  if (mode === "prisma") {
    try {
      return await prisma[DELEGATE[resource]].update({ where: { id }, data });
    } catch {
      return null;
    }
  }
  const idx = memory[resource].findIndex((r) => r.id === id);
  if (idx === -1) return null;
  memory[resource][idx] = { ...memory[resource][idx], ...data };
  return { ...memory[resource][idx] };
}

export async function remove(resource: ResourceName, id: string): Promise<boolean> {
  await ensureInit();
  if (mode === "prisma") {
    try {
      await prisma[DELEGATE[resource]].delete({ where: { id } });
      return true;
    } catch {
      return false;
    }
  }
  const before = memory[resource].length;
  memory[resource] = memory[resource].filter((r) => r.id !== id);
  return memory[resource].length < before;
}

/** Load every collection once (dashboard / risk / reports compute from this). */
export async function loadAll(): Promise<SeedData> {
  const entries = await Promise.all(RESOURCES.map(async (r) => [r, await list(r)] as const));
  return Object.fromEntries(entries) as unknown as SeedData;
}

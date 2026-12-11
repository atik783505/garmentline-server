import crypto from "crypto";

/** Any record is a plain object; the store layer whitelists fields per resource. */
export type Rec = Record<string, any>;

export const ROLES = ["OWNER", "MANAGER", "SUPERVISOR", "QC", "HR", "MERCHANDISER"] as const;
export type Role = (typeof ROLES)[number];

/** scrypt password hashing (built-in, no bcrypt dependency). Format: scrypt$salt$hash */
export function hashPassword(password: string, salt = crypto.randomBytes(16).toString("hex")): string {
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = String(stored || "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const candidate = crypto.scryptSync(password, parts[1], 64);
  const expected = Buffer.from(parts[2], "hex");
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

/** Deterministic PRNG so the demo seed is identical on every boot. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}
export function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}
/** Factory-local date (Asia/Dhaka), so "today" matches the factory floor. */
export function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
}

export interface SeedData {
  factories: Rec[];
  users: Rec[];
  buyers: Rec[];
  styles: Rec[];
  orders: Rec[];
  lines: Rec[];
  workers: Rec[];
  production: Rec[];
  attendance: Rec[];
  defects: Rec[];
  downtime: Rec[];
}

const FIRST = ["Rahim", "Karim", "Fatema", "Nasrin", "Shahidul", "Rina", "Mamun", "Sharmin", "Ariful", "Taslima", "Hasan", "Mitu", "Sumon", "Roksana", "Jahangir", "Parvin", "Rubel", "Shilpi", "Nazrul", "Aklima"];
const LAST = ["Uddin", "Begum", "Hossain", "Akter", "Islam", "Khatun", "Mia", "Sultana", "Rahman", "Chowdhury"];

/**
 * Demo seed: Demo Garments Ltd, Gazipur — 6 lines, 3 buyers, 5 styles/orders,
 * 14 days of hourly production (deterministic), attendance, defects, downtime.
 * Dates are relative to "today" at seed time so the risk demo always works:
 * the hoodie order is deliberately CRITICAL, the denim order AT_RISK.
 */
export function buildSeed(now = new Date(`${today()}T12:00:00Z`)): SeedData {
  const rand = rng(20261212);
  const factoryId = "factory-demo";
  const factories: Rec[] = [
    { id: factoryId, name: "Demo Garments Ltd", location: "Gazipur", address: "Gazipur, Bangladesh" },
  ];

  // Demo logins (documented in README; change/remove before real use).
  // Fixed salts keep the seed deterministic; real users get random salts.
  const demoUsers: Array<[string, string, string, Role, string?]> = [
    ["user-owner", "Factory Owner", "owner@garmentline.demo", "OWNER", undefined],
    ["user-manager", "Production Manager", "manager@garmentline.demo", "MANAGER", undefined],
    ["user-supervisor", "Line Supervisor", "supervisor@garmentline.demo", "SUPERVISOR", "line-1"],
    ["user-qc", "QC Inspector", "qc@garmentline.demo", "QC", undefined],
    ["user-hr", "HR Officer", "hr@garmentline.demo", "HR", undefined],
    ["user-merch", "Merchandiser", "merch@garmentline.demo", "MERCHANDISER", undefined],
  ];
  const demoPasswords: Record<string, string> = {
    "owner@garmentline.demo": "Owner123!",
    "manager@garmentline.demo": "Manager123!",
    "supervisor@garmentline.demo": "Super123!",
    "qc@garmentline.demo": "Qc12345!",
    "hr@garmentline.demo": "Hr12345!",
    "merch@garmentline.demo": "Merch123!",
  };
  const users: Rec[] = demoUsers.map(([id, name, email, role, lineId]) => ({
    id, factoryId, name, email, role, lineId: lineId ?? null,
    passwordHash: hashPassword(demoPasswords[email], `demo-salt-${id}`),
  }));

  const buyers: Rec[] = [
    { id: "buyer-nordwear", factoryId, name: "NordWear Europe", country: "Germany", contact: "Anna Weber", email: "anna@nordwear.example" },
    { id: "buyer-atlantic", factoryId, name: "Atlantic Apparel", country: "USA", contact: "John Miller", email: "john@atlantic.example" },
    { id: "buyer-sakura", factoryId, name: "Sakura Retail", country: "Japan", contact: "Yuki Tanaka", email: "yuki@sakura.example" },
  ];

  const styles: Rec[] = [
    { id: "style-polo", factoryId, code: "POLO-221", name: "Men's Pique Polo Shirt", category: "Knit", smv: 14, fabric: "Pique cotton 220 GSM" },
    { id: "style-tee", factoryId, code: "TEE-118", name: "Ladies' Basic T-Shirt", category: "Knit", smv: 8, fabric: "Single jersey 160 GSM" },
    { id: "style-denim", factoryId, code: "DEN-540", name: "Men's Slim Denim Jeans", category: "Denim", smv: 22, fabric: "Stretch denim 12 oz" },
    { id: "style-hoodie", factoryId, code: "HOOD-307", name: "Fleece Pullover Hoodie", category: "Knit", smv: 18, fabric: "Brushed fleece 300 GSM" },
    { id: "style-shirt", factoryId, code: "SHIRT-092", name: "Men's Woven Formal Shirt", category: "Woven", smv: 16, fabric: "Cotton poplin" },
  ];
  const smvOf = (styleId: string) => styles.find((s) => s.id === styleId)!.smv as number;

  // line -> style/order assignment; Line 6 also runs the polo order.
  // eff = typical efficiency of the line (Line 3 is the consistently weak line).
  const lineDefs = [
    { id: "line-1", name: "Line 1", workers: 32, machines: 30, supervisor: "Shahidul Islam", styleId: "style-polo", orderId: "order-polo", eff: 0.66 },
    { id: "line-2", name: "Line 2", workers: 28, machines: 26, supervisor: "Fatema Begum", styleId: "style-tee", orderId: "order-tee", eff: 0.7 },
    { id: "line-3", name: "Line 3", workers: 30, machines: 28, supervisor: "Mamun Mia", styleId: "style-denim", orderId: "order-denim", eff: 0.46 },
    { id: "line-4", name: "Line 4", workers: 26, machines: 24, supervisor: "Rina Akter", styleId: "style-hoodie", orderId: "order-hoodie", eff: 0.55 },
    { id: "line-5", name: "Line 5", workers: 24, machines: 22, supervisor: "Ariful Rahman", styleId: "style-shirt", orderId: "order-shirt", eff: 0.62 },
    { id: "line-6", name: "Line 6", workers: 30, machines: 28, supervisor: "Nasrin Sultana", styleId: "style-polo", orderId: "order-polo", eff: 0.6 },
  ];
  const lines: Rec[] = lineDefs.map((l) => ({
    id: l.id, factoryId, name: l.name, workers: l.workers, machines: l.machines,
    supervisor: l.supervisor, currentStyleId: l.styleId, currentOrderId: l.orderId, status: "RUNNING",
  }));

  // Workers per line
  const workers: Rec[] = [];
  for (const l of lineDefs) {
    for (let i = 0; i < l.workers; i++) {
      const n = workers.length;
      workers.push({
        id: `worker-${l.id}-${i + 1}`, factoryId, lineId: l.id,
        name: `${FIRST[(n * 7 + 3) % FIRST.length]} ${LAST[(n * 3 + 1) % LAST.length]}`,
        designation: i === 0 ? "SUPERVISOR" : i % 9 === 8 ? "QC" : i % 4 === 3 ? "HELPER" : "OPERATOR",
        skillLevel: i % 5 === 0 ? "A" : i % 3 === 0 ? "C" : "B",
        phone: null, joinedAt: isoDate(addDays(now, -180 - (n % 400))), status: "ACTIVE",
      });
    }
  }

  // 14 days of hourly production (8 slots/day, 08:00-15:00), deterministic.
  // Patterns: efficiency improves over the 14 days, first day of each week is low,
  // Line 3 stays weak, small hourly noise.
  const production: Rec[] = [];
  const producedByOrder: Record<string, number> = {};
  for (let dayOffset = -13; dayOffset <= 0; dayOffset++) {
    const date = isoDate(addDays(now, dayOffset));
    const dayIndex = dayOffset + 13; // 0..13
    const ramp = 0.88 + (dayIndex / 13) * 0.14; // improving trend
    const weekDip = dayIndex % 7 === 0 ? 0.85 : 1; // low after weekend
    for (const l of lineDefs) {
      const smv = smvOf(l.styleId);
      const hourlyAt100 = (l.workers * 60) / smv;
      const targetQty = Math.round(hourlyAt100 * 0.65); // 65% efficiency target
      for (let h = 0; h < 8; h++) {
        const hourFactor = h === 0 ? 0.82 : h === 4 ? 0.9 : 1; // warm-up / after lunch
        const noise = 0.92 + rand() * 0.16;
        const producedQty = Math.max(1, Math.round(hourlyAt100 * l.eff * ramp * weekDip * hourFactor * noise));
        production.push({
          id: `prod-${l.id}-${date}-${8 + h}`, factoryId, lineId: l.id,
          orderId: l.orderId, styleId: l.styleId, date, hour: 8 + h,
          producedQty, targetQty, workers: l.workers, workingMinutes: 60,
          enteredBy: "user-supervisor",
        });
        producedByOrder[l.orderId] = (producedByOrder[l.orderId] || 0) + producedQty;
      }
    }
  }

  // Orders: quantity = already produced + chosen remaining, so risk levels are stable.
  // hoodie: huge remaining, shipment in 6 days  -> CRITICAL (the demo story)
  // denim:  remaining ~11 days of output, shipment in 12 days -> AT_RISK
  const orderDefs = [
    { id: "order-polo", orderNo: "NW-2026-1041", buyerId: "buyer-nordwear", styleId: "style-polo", lineId: "line-1", remaining: 8000, shipInDays: 18, unitPrice: 4.85, sizeBreakdown: "S:M:L:XL = 1:2:2:1", colorBreakdown: "Navy, White, Black" },
    { id: "order-tee", orderNo: "AA-2026-2210", buyerId: "buyer-atlantic", styleId: "style-tee", lineId: "line-2", remaining: 6000, shipInDays: 14, unitPrice: 2.4, sizeBreakdown: "XS:S:M:L = 1:2:2:1", colorBreakdown: "Pink, Mint, White" },
    { id: "order-denim", orderNo: "AA-2026-2198", buyerId: "buyer-atlantic", styleId: "style-denim", lineId: "line-3", remaining: 3200, shipInDays: 12, unitPrice: 7.9, sizeBreakdown: "30-38 waist", colorBreakdown: "Indigo, Black" },
    { id: "order-hoodie", orderNo: "NW-2026-1055", buyerId: "buyer-nordwear", styleId: "style-hoodie", lineId: "line-4", remaining: 9000, shipInDays: 6, unitPrice: 6.6, sizeBreakdown: "S:M:L:XL = 1:2:2:1", colorBreakdown: "Charcoal, Olive" },
    { id: "order-shirt", orderNo: "SK-2026-0771", buyerId: "buyer-sakura", styleId: "style-shirt", lineId: "line-5", remaining: 3000, shipInDays: 10, unitPrice: 5.25, sizeBreakdown: "S:M:L:XL = 1:2:2:1", colorBreakdown: "Sky blue, White" },
  ];
  const orders: Rec[] = orderDefs.map((o) => ({
    id: o.id, factoryId, orderNo: o.orderNo, buyerId: o.buyerId, styleId: o.styleId, lineId: o.lineId,
    quantity: (producedByOrder[o.id] || 0) + o.remaining,
    unitPrice: o.unitPrice, currency: "USD",
    shipmentDate: isoDate(addDays(now, o.shipInDays)),
    startDate: isoDate(addDays(now, -13)), status: "RUNNING",
    sizeBreakdown: o.sizeBreakdown, colorBreakdown: o.colorBreakdown,
  }));

  // Attendance: every worker, 14 days. Absenteeism spikes on week-start days.
  const attendance: Rec[] = [];
  for (let dayOffset = -13; dayOffset <= 0; dayOffset++) {
    const date = isoDate(addDays(now, dayOffset));
    const dayIndex = dayOffset + 13;
    const absentRate = dayIndex % 7 === 0 ? 0.11 : 0.045;
    for (const w of workers) {
      const r = rand();
      const status = r < absentRate ? "ABSENT" : r < absentRate + 0.05 ? "LATE" : "PRESENT";
      attendance.push({
        id: `att-${w.id}-${date}`, factoryId, workerId: w.id, lineId: w.lineId, date, status,
        overtimeHours: status === "PRESENT" && rand() < 0.18 ? 2 : 0,
      });
    }
  }

  // Defects: daily per line. Skip stitch dominates on Line 3 (denim) — the Pareto story.
  const defects: Rec[] = [];
  const defectTypes = ["SKIP_STITCH", "BROKEN_STITCH", "MEASUREMENT", "STAIN", "HOLE", "OTHER"];
  for (let dayOffset = -13; dayOffset <= 0; dayOffset++) {
    const date = isoDate(addDays(now, dayOffset));
    for (const l of lineDefs) {
      const dayProduction = production
        .filter((p) => p.lineId === l.id && p.date === date)
        .reduce((sum, p) => sum + p.producedQty, 0);
      const checkedQty = Math.round(dayProduction * 0.6);
      const baseRate = l.id === "line-3" ? 0.055 : l.id === "line-4" ? 0.032 : 0.02;
      for (const type of defectTypes) {
        const share =
          l.id === "line-3" && type === "SKIP_STITCH" ? 0.52
          : type === "SKIP_STITCH" ? 0.24
          : type === "BROKEN_STITCH" ? 0.2
          : type === "MEASUREMENT" ? 0.18
          : type === "STAIN" ? 0.16
          : type === "HOLE" ? 0.1 : 0.12;
        const defectQty = Math.max(0, Math.round(checkedQty * baseRate * share * (0.8 + rand() * 0.4)));
        if (defectQty === 0) continue;
        defects.push({
          id: `def-${l.id}-${date}-${type}`, factoryId, lineId: l.id,
          orderId: l.orderId, styleId: l.styleId, date, defectType: type,
          defectQty, checkedQty, reworkQty: Math.round(defectQty * 0.85),
          reworkStatus: dayOffset < -2 ? "DONE" : dayOffset < 0 ? "IN_PROGRESS" : "PENDING",
          inspector: "user-qc",
        });
      }
    }
  }

  // Downtime: a few stoppages per line over the 14 days.
  const downtime: Rec[] = [];
  const reasons = ["MACHINE_BREAKDOWN", "NO_CUTTING_SUPPLY", "POWER_CUT", "STYLE_CHANGEOVER", "NO_TRIM"];
  for (const l of lineDefs) {
    for (let i = 0; i < 6; i++) {
      const date = isoDate(addDays(now, -Math.floor(rand() * 14)));
      downtime.push({
        id: `down-${l.id}-${i + 1}`, factoryId, lineId: l.id, date,
        reason: l.id === "line-3" && i < 3 ? "MACHINE_BREAKDOWN" : reasons[Math.floor(rand() * reasons.length)],
        minutes: 15 + Math.floor(rand() * 75),
        note: null,
      });
    }
  }

  return { factories, users, buyers, styles, orders, lines, workers, production, attendance, defects, downtime };
}

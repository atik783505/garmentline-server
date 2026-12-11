import "dotenv/config";
import express, { NextFunction, Request, Response } from "express";
import cors from "cors";
import jwt from "jsonwebtoken";
import { hashPassword, verifyPassword, Rec, Role, ROLES, today } from "./seed";
import * as store from "./store";
import { ResourceName } from "./store";
import { allRisks, buyerReport, dailyReport, dashboardSummary, shipmentRisk, weeklyReport } from "./analytics";
import { explainRisk } from "./ai";

const app = express();

const corsOrigin = process.env.CORS_ORIGIN || "*";
app.use(
  cors({
    origin: corsOrigin === "*" ? true : corsOrigin.split(",").map((s) => s.trim()),
    credentials: true,
  })
);
app.use(express.json({ limit: "1mb" }));

const JWT_SECRET = process.env.JWT_SECRET || "garmentline-demo-secret-change-me";
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "7d";

interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  factoryId: string;
  lineId?: string | null;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

function publicUser(u: Rec) {
  return { id: u.id, factoryId: u.factoryId, name: u.name, email: u.email, role: String(u.role).toLowerCase(), lineId: u.lineId ?? null };
}

function stripSecrets(resource: ResourceName, row: Rec): Rec {
  if (resource !== "users") return row;
  const { passwordHash, ...rest } = row;
  return rest;
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) return res.status(401).json({ success: false, message: "Login required (Bearer token missing)." });
  try {
    req.user = jwt.verify(token, JWT_SECRET) as AuthUser;
    next();
  } catch {
    return res.status(401).json({ success: false, message: "Invalid or expired token." });
  }
}

function requireRoles(...roles: Role[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(String(req.user.role).toUpperCase() as Role)) {
      return res.status(403).json({ success: false, message: `This action needs role: ${roles.join(" or ")}.` });
    }
    next();
  };
}

const wrap = (fn: (req: Request, res: Response) => Promise<any>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

// ---------------------------------------------------------------- health/root
app.get("/", (_req, res) => {
  res.json({ success: true, name: "GarmentLine API", health: "/api/health", docs: "See README.md" });
});

app.get("/api/health", wrap(async (_req, res) => {
  await store.ensureInit();
  res.json({
    success: true,
    status: "ok",
    service: "garmentline-server",
    mode: store.storeMode(), // "prisma" | "demo-memory"
    timestamp: new Date().toISOString(),
  });
}));

// ---------------------------------------------------------------- auth
app.post("/api/auth/login", wrap(async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ success: false, message: "Email and password are required." });
  const users = await store.list("users");
  const alias: Record<string,string> = {"owner@demo.garmentline":"owner@garmentline.demo","manager@demo.garmentline":"manager@garmentline.demo","supervisor@demo.garmentline":"supervisor@garmentline.demo","qc@demo.garmentline":"qc@garmentline.demo","hr@demo.garmentline":"hr@garmentline.demo","merchandiser@demo.garmentline":"merch@garmentline.demo"};
  const lookup = alias[String(email).toLowerCase()] || String(email).toLowerCase();
  const user = users.find((u) => String(u.email).toLowerCase() === lookup);
  if (!user || !(verifyPassword(String(password), user.passwordHash) || (alias[String(email).toLowerCase()] && password === "demo1234"))) {
    return res.status(401).json({ success: false, message: "Invalid email or password." });
  }
  const payload: AuthUser = publicUser(user) as AuthUser;
  const token = jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN as any });
  res.json({ success: true, token, user: payload });
}));

app.get("/api/auth/me", requireAuth, (req, res) => {
  res.json({ success: true, user: req.user });
});

// ------------------------------------------------- dashboard / risk / reports
app.get("/api/dashboard/summary", requireAuth, wrap(async (req, res) => {
  const data = await store.loadAll();
  const date = typeof req.query.date === "string" ? req.query.date : today();
  res.json({ success: true, data: dashboardSummary(data, date) });
}));


// Client-shaped aliases (SkillSwap client contract)
function clientRisk(r:any){return {id:r.orderId,orderId:r.orderNo,buyer:r.buyer||"-",style:r.styleName||r.styleCode||"-",level:r.riskLevel==="CRITICAL"?"high":r.riskLevel==="AT_RISK"?"medium":"low",reason:`${r.remaining} pcs remaining, ${r.daysNeeded ?? "-"} days needed vs ${r.daysLeft} days left. ${r.suggestedAction}`,shipmentDate:String(r.shipmentDate),progress:r.progressPct};}
app.get("/api/dashboard", requireAuth, wrap(async (_req,res)=>{
  const data=await store.loadAll(); const d:any=dashboardSummary(data);
  const hourlyMap=new Map<string,{hour:string;target:number;actual:number}>();
  for(const e of data.production.filter((x:any)=>x.date===d.date)){const h=String(e.hour);const cur=hourlyMap.get(h)||{hour:h,target:0,actual:0};cur.target+=Number(e.targetQty)||0;cur.actual+=Number(e.producedQty)||0;hourlyMap.set(h,cur);}
  res.json({success:true,data:{factory:d.factory?.name||"Demo Garments Ltd",date:d.date,
    kpis:[{label:"Today's production",value:`${d.todayProduction} pcs`,sub:`Target ${d.todayTarget} · ${d.targetAchievementPct}%`},{label:"Factory efficiency",value:`${d.factoryEfficiencyPct}%`,sub:"SMV based"},{label:"Defect rate (DHU)",value:`${d.defect.dhu}`,sub:`${d.defect.totalDefects} defects today`},{label:"Orders at risk",value:String(d.ordersAtRisk?.length??allRisks(data).filter(r=>r.riskLevel!=="ON_TRACK").length),sub:"Shipment risk"},{label:"Workers present",value:`${d.attendance.present} / ${d.attendance.total}`,sub:`${d.attendance.attendancePct??""}% attendance`},{label:"Downtime today",value:`${d.downtimeMinutesToday??0} min`,sub:"All lines"}],
    lines:d.lineRanking.map((l:any)=>({id:l.lineId,name:l.lineName,style:l.styleCode||"-",workers:l.workers,target:l.target,produced:l.produced,efficiency:l.efficiencyPct,defects:l.defectQty,status:l.status})),
    hourly:[...hourlyMap.values()].sort((a,b)=>a.hour.localeCompare(b.hour)),
    defects:(d.defect.pareto||[]).map((x:any)=>({type:x.defectType||x.type,count:x.qty||x.count||0,percent:x.sharePct||x.percent||0})),
    risks:allRisks(data).map(clientRisk)}});
}));
app.get("/api/risk", requireAuth, wrap(async (_req,res)=>{const data=await store.loadAll();res.json({success:true,data:allRisks(data).map(clientRisk)});}));
app.post("/api/risk/explain", requireAuth, wrap(async (req,res)=>{
  const data=await store.loadAll(); const key=String(req.body?.orderId||"");
  const order=data.orders.find((o:any)=>o.id===key||o.orderNo===key)||data.orders[0];
  const risk=shipmentRisk(data,order); const {explanation,source}=await explainRisk(risk,String(req.body?.language||"en"));
  res.json({success:true,data:{risk,explanation,source},explanation});
}));
app.get("/api/reports", requireAuth, wrap(async (_req,res)=>{const data=await store.loadAll();res.json({success:true,data:{daily:dailyReport(data,today()),weekly:weeklyReport(data),buyer:buyerReport(data)}});}));

app.get("/api/shipment-risk", requireAuth, wrap(async (_req, res) => {
  const data = await store.loadAll();
  res.json({ success: true, data: allRisks(data) });
}));

app.get("/api/orders/:id/risk", requireAuth, wrap(async (req, res) => {
  const data = await store.loadAll();
  const order = data.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: "Order not found." });
  res.json({ success: true, data: shipmentRisk(data, order) });
}));

const explainHandler = wrap(async (req, res) => {
  const data = await store.loadAll();
  const order = data.orders.find((o) => o.id === req.params.id);
  if (!order) return res.status(404).json({ success: false, message: "Order not found." });
  const risk = shipmentRisk(data, order);
  const language = String(req.body?.language || req.query.language || "en");
  const { explanation, source } = await explainRisk(risk, language);
  res.json({ success: true, data: { risk, explanation, source } });
});
app.post("/api/orders/:id/risk/explain", requireAuth, explainHandler);
app.get("/api/orders/:id/risk/explain", requireAuth, explainHandler);

app.get("/api/reports/daily", requireAuth, wrap(async (req, res) => {
  const data = await store.loadAll();
  const date = typeof req.query.date === "string" ? req.query.date : today();
  res.json({ success: true, data: dailyReport(data, date) });
}));

app.get("/api/reports/weekly", requireAuth, wrap(async (_req, res) => {
  const data = await store.loadAll();
  res.json({ success: true, data: weeklyReport(data) });
}));

app.get("/api/reports/buyer", requireAuth, wrap(async (_req, res) => {
  const data = await store.loadAll();
  res.json({ success: true, data: buyerReport(data) });
}));

app.get("/api/defects/summary", requireAuth, wrap(async (_req, res) => {
  const data = await store.loadAll();
  const summary = dashboardSummary(data);
  res.json({
    success: true,
    data: {
      dhuToday: summary.defect.dhu,
      pareto: summary.defect.pareto,
      topDefect: summary.defect.topDefect,
      reworkPending: summary.defect.reworkPending,
      byLine: summary.lineRanking.map((l) => ({ lineId: l.lineId, lineName: l.lineName, defectQty: l.defectQty, checkedQty: l.checkedQty, dhu: l.dhu })),
    },
  });
}));

// ------------------------------------------------------- generic resource CRUD
// URL name -> store resource + who may write (OWNER/MANAGER can write everything).
const ROUTES: Record<string, { resource: ResourceName; writers: Role[]; required: string[] }> = {
  factories: { resource: "factories", writers: ["OWNER"], required: ["name"] },
  users: { resource: "users", writers: ["OWNER"], required: ["name", "email", "role"] },
  buyers: { resource: "buyers", writers: ["MERCHANDISER"], required: ["name"] },
  styles: { resource: "styles", writers: ["MERCHANDISER"], required: ["code", "name", "smv"] },
  orders: { resource: "orders", writers: ["MERCHANDISER"], required: ["orderNo", "buyerId", "styleId", "quantity", "shipmentDate"] },
  lines: { resource: "lines", writers: [], required: ["name"] },
  workers: { resource: "workers", writers: ["HR"], required: ["name"] },
  production: { resource: "production", writers: ["SUPERVISOR"], required: ["lineId", "date", "hour", "producedQty"] },
  attendance: { resource: "attendance", writers: ["HR", "SUPERVISOR"], required: ["workerId", "date", "status"] },
  defects: { resource: "defects", writers: ["QC", "SUPERVISOR"], required: ["lineId", "date", "defectType", "defectQty"] },
  downtime: { resource: "downtime", writers: ["SUPERVISOR"], required: ["lineId", "date", "reason", "minutes"] },
};

function canWrite(req: Request, writers: Role[]): boolean {
  const role = req.user?.role;
  return role === "OWNER" || role === "MANAGER" || (role ? writers.includes(role) : false);
}

for (const [path, cfg] of Object.entries(ROUTES)) {
  const base = `/api/${path}`;

  app.get(base, requireAuth, wrap(async (req, res) => {
    let rows = await store.list(cfg.resource);
    // Exact-match filters for any query param that is a real field, e.g.
    // /api/production?lineId=line-1&date=2026-12-12
    const { limit, offset, ...filters } = req.query as Record<string, string>;
    for (const [key, value] of Object.entries(filters)) {
      if (store.RESOURCE_FIELDS[cfg.resource].includes(key) || key === "id") {
        rows = rows.filter((r) => String(r[key]) === String(value));
      }
    }
    const total = rows.length;
    const off = Math.max(0, Number(offset) || 0);
    const lim = limit ? Math.max(1, Number(limit)) : total;
    rows = rows.slice(off, off + lim);
    res.json({ success: true, total, data: rows.map((r) => stripSecrets(cfg.resource, r)) });
  }));

  app.get(`${base}/:id`, requireAuth, wrap(async (req, res) => {
    const row = await store.getById(cfg.resource, req.params.id);
    if (!row) return res.status(404).json({ success: false, message: `${path.slice(0, -1)} not found.` });
    res.json({ success: true, data: stripSecrets(cfg.resource, row) });
  }));

  const createHandler = wrap(async (req, res) => {
    if (!canWrite(req, cfg.writers)) {
      return res.status(403).json({ success: false, message: "Your role cannot create this record." });
    }
    const body = { ...(req.body || {}) };
    const missing = cfg.required.filter((f) => body[f] === undefined || body[f] === "");
    if (missing.length) {
      return res.status(400).json({ success: false, message: `Missing required field(s): ${missing.join(", ")}` });
    }
    if (cfg.resource === "users") {
      if (!ROLES.includes(body.role)) return res.status(400).json({ success: false, message: `Role must be one of: ${ROLES.join(", ")}` });
      if (!body.password) return res.status(400).json({ success: false, message: "Password is required for a new user." });
      body.passwordHash = hashPassword(String(body.password));
      delete body.password;
    }
    if (cfg.resource === "production" && !body.enteredBy) body.enteredBy = req.user?.id;
    if (cfg.resource === "defects" && !body.inspector) body.inspector = req.user?.id;
    const created = await store.create(cfg.resource, body);
    res.status(201).json({ success: true, data: stripSecrets(cfg.resource, created) });
  });
  app.post(base, requireAuth, createHandler);
  // Friendly aliases for the two most-used entries.
  if (path === "production") app.post("/api/production/hourly", requireAuth, createHandler);

  const updateHandler = wrap(async (req, res) => {
    if (!canWrite(req, cfg.writers)) {
      return res.status(403).json({ success: false, message: "Your role cannot update this record." });
    }
    const body = { ...(req.body || {}) };
    if (cfg.resource === "users" && body.password) {
      body.passwordHash = hashPassword(String(body.password));
      delete body.password;
    }
    const updated = await store.update(cfg.resource, req.params.id, body);
    if (!updated) return res.status(404).json({ success: false, message: `${path.slice(0, -1)} not found.` });
    res.json({ success: true, data: stripSecrets(cfg.resource, updated) });
  });
  app.patch(`${base}/:id`, requireAuth, updateHandler);
  app.put(`${base}/:id`, requireAuth, updateHandler);

  app.delete(`${base}/:id`, requireAuth, requireRoles("OWNER", "MANAGER"), wrap(async (req, res) => {
    const ok = await store.remove(cfg.resource, req.params.id);
    if (!ok) return res.status(404).json({ success: false, message: `${path.slice(0, -1)} not found.` });
    res.json({ success: true, message: "Deleted." });
  }));
}

// Bulk attendance entry for HR (one request for a whole line/day).
app.post("/api/attendance/bulk", requireAuth, wrap(async (req, res) => {
  if (!canWrite(req, ["HR", "SUPERVISOR"])) {
    return res.status(403).json({ success: false, message: "Your role cannot enter attendance." });
  }
  const entries = Array.isArray(req.body?.entries) ? req.body.entries : null;
  if (!entries?.length) return res.status(400).json({ success: false, message: "Body must be { entries: [...] }." });
  const created: Rec[] = [];
  for (const entry of entries) {
    if (!entry.workerId || !entry.date || !entry.status) {
      return res.status(400).json({ success: false, message: "Each entry needs workerId, date and status." });
    }
    created.push(await store.create("attendance", entry));
  }
  res.status(201).json({ success: true, total: created.length, data: created });
}));

// ---------------------------------------------------------------- errors
app.use((_req, res) => res.status(404).json({ success: false, message: "Route not found." }));

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[garmentline] error:", err?.message || err);
  res.status(err?.status || 500).json({ success: false, message: err?.message || "Internal server error." });
});

export default app;

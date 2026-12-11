import { Rec, SeedData, today } from "./seed";

const round = (n: number, digits = 1) => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};
const sum = (rows: Rec[], field: string) => rows.reduce((s, r) => s + (Number(r[field]) || 0), 0);

/** Line efficiency % = (produced pieces x SMV) / (workers x working minutes) x 100 */
export function efficiencyPct(produced: number, smv: number, workers: number, minutes: number): number {
  if (!workers || !minutes) return 0;
  return round(((produced * smv) / (workers * minutes)) * 100, 1);
}

function daysBetween(fromIso: string, toIso: string): number {
  const ms = Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`);
  return Math.round(ms / 86400000);
}

export interface ShipmentRisk {
  orderId: string;
  orderNo: string;
  buyer: string | null;
  styleCode: string | null;
  styleName: string | null;
  line: string | null;
  quantity: number;
  produced: number;
  remaining: number;
  progressPct: number;
  shipmentDate: string;
  daysLeft: number;
  avgDailyProduction: number;
  daysNeeded: number | null;
  requiredDailyProduction: number | null;
  riskLevel: "ON_TRACK" | "AT_RISK" | "CRITICAL" | "COMPLETED";
  suggestedAction: string;
}

/**
 * Shipment risk (rule-based, no AI needed):
 *   remaining / recent average daily production = days needed,
 *   compared with days left to shipment.
 *   ratio <= 0.85 ON_TRACK, <= 1.15 AT_RISK, otherwise CRITICAL.
 */
export function shipmentRisk(data: SeedData, order: Rec, asOf = today()): ShipmentRisk {
  const style = data.styles.find((s) => s.id === order.styleId);
  const buyer = data.buyers.find((b) => b.id === order.buyerId);
  const line = data.lines.find((l) => l.id === order.lineId);
  const entries = data.production.filter((p) => p.orderId === order.id);
  const produced = sum(entries, "producedQty");
  const remaining = Math.max(0, (Number(order.quantity) || 0) - produced);
  const daysLeft = daysBetween(asOf, order.shipmentDate);

  // Average daily production over the last 7 recorded days for this order.
  const byDate = new Map<string, number>();
  for (const e of entries) byDate.set(e.date, (byDate.get(e.date) || 0) + (Number(e.producedQty) || 0));
  const recentDays = [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-7);
  const avgDaily = recentDays.length ? sum(recentDays.map(([, v]) => ({ v })), "v") / recentDays.length : 0;

  const daysNeeded = remaining === 0 ? 0 : avgDaily > 0 ? remaining / avgDaily : null;
  const requiredDaily = remaining === 0 ? 0 : daysLeft > 0 ? remaining / daysLeft : null;

  let riskLevel: ShipmentRisk["riskLevel"];
  if (remaining === 0 || order.status === "COMPLETED" || order.status === "SHIPPED") riskLevel = "COMPLETED";
  else if (daysNeeded === null || daysLeft < 0) riskLevel = "CRITICAL";
  else {
    const ratio = daysLeft === 0 ? Infinity : daysNeeded / daysLeft;
    riskLevel = ratio <= 0.85 ? "ON_TRACK" : ratio <= 1.15 ? "AT_RISK" : "CRITICAL";
  }

  let suggestedAction: string;
  if (riskLevel === "COMPLETED") {
    suggestedAction = "Order quantity is complete. Move to finishing, packing and shipment preparation.";
  } else if (riskLevel === "ON_TRACK") {
    suggestedAction = `On track: at the current average of ${Math.round(avgDaily)} pcs/day the order finishes in about ${daysNeeded?.toFixed(1)} days, before the shipment date. Keep monitoring hourly output.`;
  } else {
    const gapPct = requiredDaily && avgDaily ? Math.max(0, (requiredDaily / avgDaily - 1) * 100) : 100;
    const lineWorkers = data.lines
      .filter((l) => l.currentOrderId === order.id)
      .reduce((s, l) => s + (Number(l.workers) || 0), 0) || Number(line?.workers) || 25;
    const extraOperators = Math.max(1, Math.ceil((lineWorkers * gapPct) / 100));
    const overtimeHours = Math.min(4, Math.max(1, Math.ceil(((gapPct / 100) * 8) * 2) / 2));
    const lateDays = daysNeeded !== null ? Math.max(0, Math.ceil(daysNeeded - Math.max(daysLeft, 0))) : null;
    const recovery = gapPct > 60
      ? `One line cannot recover this alone: allocate an additional line (or subcontract part of the quantity), run ${overtimeHours} hours overtime per day, and talk to the buyer now about a partial shipment or date extension before air freight becomes the only option.`
      : gapPct <= 5
        ? `Current speed is just enough, but there is almost no buffer - one absent-heavy day or machine breakdown makes it late. Protect this line (no style changeover, priority cutting supply), monitor hourly, and keep 1 hour overtime ready.`
        : `Suggested: add about ${extraOperators} operator(s) or run ${overtimeHours} hour(s) overtime per day, and inform the buyer early if the date cannot be recovered.`;
    suggestedAction =
      `At the current average of ${Math.round(avgDaily)} pcs/day, ${remaining.toLocaleString()} remaining pieces need about ${daysNeeded?.toFixed(1)} days but only ${daysLeft} days are left` +
      (lateDays ? ` (about ${lateDays} days late)` : "") +
      `. Required output is ${requiredDaily ? Math.round(requiredDaily).toLocaleString() : "-"} pcs/day (${round(gapPct, 0)}% more). ${recovery}`;
  }

  return {
    orderId: order.id, orderNo: order.orderNo,
    buyer: buyer?.name ?? null, styleCode: style?.code ?? null, styleName: style?.name ?? null,
    line: line?.name ?? null,
    quantity: Number(order.quantity) || 0, produced, remaining,
    progressPct: order.quantity ? round((produced / order.quantity) * 100, 1) : 0,
    shipmentDate: order.shipmentDate, daysLeft,
    avgDailyProduction: round(avgDaily, 0),
    daysNeeded: daysNeeded === null ? null : round(daysNeeded, 1),
    requiredDailyProduction: requiredDaily === null ? null : round(requiredDaily, 0),
    riskLevel, suggestedAction,
  };
}

export function allRisks(data: SeedData, asOf = today()): ShipmentRisk[] {
  const order = { CRITICAL: 0, AT_RISK: 1, ON_TRACK: 2, COMPLETED: 3 } as const;
  return data.orders
    .map((o) => shipmentRisk(data, o, asOf))
    .sort((a, b) => order[a.riskLevel] - order[b.riskLevel]);
}

function lineStats(data: SeedData, date: string) {
  return data.lines.map((line) => {
    const entries = data.production.filter((p) => p.lineId === line.id && p.date === date);
    const style = data.styles.find((s) => s.id === (entries[0]?.styleId || line.currentStyleId));
    const produced = sum(entries, "producedQty");
    const target = sum(entries, "targetQty");
    const minutes = sum(entries, "workingMinutes") || entries.length * 60;
    const workers = Number(line.workers) || 0;
    const defectsToday = data.defects.filter((d) => d.lineId === line.id && d.date === date);
    const defectQty = sum(defectsToday, "defectQty");
    // checkedQty is recorded per defect-type row for the same inspection; take max, not sum.
    const checkedQty = defectsToday.reduce((m, d) => Math.max(m, Number(d.checkedQty) || 0), 0);
    const attendanceToday = data.attendance.filter((a) => a.lineId === line.id && a.date === date);
    const present = attendanceToday.filter((a) => a.status === "PRESENT" || a.status === "LATE").length;
    return {
      lineId: line.id, lineName: line.name, supervisor: line.supervisor ?? null,
      styleCode: style?.code ?? null, workers,
      produced, target,
      targetAchievementPct: target ? round((produced / target) * 100, 1) : 0,
      efficiencyPct: efficiencyPct(produced, Number(style?.smv) || 0, workers, minutes),
      defectQty, checkedQty,
      dhu: checkedQty ? round((defectQty / checkedQty) * 100, 2) : 0,
      attendancePct: attendanceToday.length ? round((present / attendanceToday.length) * 100, 1) : 0,
      downtimeMinutes: sum(data.downtime.filter((d) => d.lineId === line.id && d.date === date), "minutes"),
      status: produced === 0 ? "NO_DATA" : target && produced / target >= 0.95 ? "GREEN" : target && produced / target >= 0.8 ? "YELLOW" : "RED",
    };
  });
}

export function dashboardSummary(data: SeedData, date = today()) {
  const lines = lineStats(data, date);
  const ranked = [...lines].sort((a, b) => b.efficiencyPct - a.efficiencyPct);
  const totalProduced = lines.reduce((s, l) => s + l.produced, 0);
  const totalTarget = lines.reduce((s, l) => s + l.target, 0);
  // Factory efficiency: weighted by earned minutes / attended minutes.
  let earned = 0, attended = 0;
  for (const line of data.lines) {
    const entries = data.production.filter((p) => p.lineId === line.id && p.date === date);
    const style = data.styles.find((s) => s.id === (entries[0]?.styleId || line.currentStyleId));
    earned += sum(entries, "producedQty") * (Number(style?.smv) || 0);
    attended += (Number(line.workers) || 0) * (sum(entries, "workingMinutes") || entries.length * 60);
  }
  const defectsToday = data.defects.filter((d) => d.date === date);
  const totalDefects = sum(defectsToday, "defectQty");
  const totalChecked = lines.reduce((s, l) => s + l.checkedQty, 0);
  const attendanceToday = data.attendance.filter((a) => a.date === date);
  const present = attendanceToday.filter((a) => a.status === "PRESENT").length;
  const late = attendanceToday.filter((a) => a.status === "LATE").length;
  const absent = attendanceToday.filter((a) => a.status === "ABSENT").length;

  // Defect Pareto (last 14 days) for the "top defect" story.
  const paretoMap = new Map<string, number>();
  for (const d of data.defects) paretoMap.set(d.defectType, (paretoMap.get(d.defectType) || 0) + (Number(d.defectQty) || 0));
  const paretoTotal = [...paretoMap.values()].reduce((s, v) => s + v, 0);
  const defectPareto = [...paretoMap.entries()]
    .map(([defectType, qty]) => ({ defectType, qty, pct: paretoTotal ? round((qty / paretoTotal) * 100, 1) : 0 }))
    .sort((a, b) => b.qty - a.qty);

  // 7-day production trend
  const dates = [...new Set(data.production.map((p) => p.date))].sort().slice(-7);
  const trend = dates.map((d) => ({
    date: d,
    produced: sum(data.production.filter((p) => p.date === d), "producedQty"),
    target: sum(data.production.filter((p) => p.date === d), "targetQty"),
  }));

  const risks = allRisks(data, date);
  return {
    date,
    factory: data.factories[0] ? { id: data.factories[0].id, name: data.factories[0].name, location: data.factories[0].location ?? null } : null,
    todayProduction: totalProduced,
    todayTarget: totalTarget,
    targetAchievementPct: totalTarget ? round((totalProduced / totalTarget) * 100, 1) : 0,
    factoryEfficiencyPct: attended ? round((earned / attended) * 100, 1) : 0,
    defect: {
      totalDefects, checkedQty: totalChecked,
      dhu: totalChecked ? round((totalDefects / totalChecked) * 100, 2) : 0,
      reworkPending: sum(data.defects.filter((d) => d.reworkStatus !== "DONE"), "reworkQty"),
      pareto: defectPareto,
      topDefect: defectPareto[0] ?? null,
    },
    attendance: {
      total: attendanceToday.length, present, late, absent,
      attendancePct: attendanceToday.length ? round(((present + late) / attendanceToday.length) * 100, 1) : 0,
      absenteeismPct: attendanceToday.length ? round((absent / attendanceToday.length) * 100, 1) : 0,
      overtimeHours: round(sum(attendanceToday, "overtimeHours"), 1),
    },
    downtimeMinutesToday: lines.reduce((s, l) => s + l.downtimeMinutes, 0),
    lineRanking: ranked,
    bestLine: ranked[0] ?? null,
    weakestLine: ranked[ranked.length - 1] ?? null,
    ordersAtRisk: risks.filter((r) => r.riskLevel === "AT_RISK" || r.riskLevel === "CRITICAL"),
    shipmentRisks: risks,
    productionTrend7d: trend,
    counts: {
      lines: data.lines.length, workers: data.workers.length,
      buyers: data.buyers.length, orders: data.orders.length, styles: data.styles.length,
    },
  };
}

export function dailyReport(data: SeedData, date = today()) {
  const summary = dashboardSummary(data, date);
  return {
    type: "daily", date,
    factoryEfficiencyPct: summary.factoryEfficiencyPct,
    todayProduction: summary.todayProduction, todayTarget: summary.todayTarget,
    targetAchievementPct: summary.targetAchievementPct,
    defect: summary.defect, attendance: summary.attendance,
    downtimeMinutesToday: summary.downtimeMinutesToday,
    lines: summary.lineRanking,
  };
}

export function weeklyReport(data: SeedData) {
  const dates = [...new Set(data.production.map((p) => p.date))].sort().slice(-7);
  const days = dates.map((d) => {
    const s = dashboardSummary(data, d);
    return {
      date: d, produced: s.todayProduction, target: s.todayTarget,
      efficiencyPct: s.factoryEfficiencyPct, dhu: s.defect.dhu,
      attendancePct: s.attendance.attendancePct,
    };
  });
  const avg = (field: string) => (days.length ? round(days.reduce((s, d: any) => s + d[field], 0) / days.length, 1) : 0);
  return {
    type: "weekly", from: dates[0] ?? null, to: dates[dates.length - 1] ?? null, days,
    totals: {
      produced: days.reduce((s, d) => s + d.produced, 0),
      target: days.reduce((s, d) => s + d.target, 0),
      avgEfficiencyPct: avg("efficiencyPct"), avgDhu: avg("dhu"), avgAttendancePct: avg("attendancePct"),
    },
    lineRanking: dashboardSummary(data).lineRanking,
  };
}

export function buyerReport(data: SeedData) {
  const risks = allRisks(data);
  return {
    type: "buyer",
    buyers: data.buyers.map((buyer) => {
      const orders = risks.filter((r) => data.orders.find((o) => o.id === r.orderId)?.buyerId === buyer.id);
      return {
        buyerId: buyer.id, buyer: buyer.name, country: buyer.country ?? null,
        orderCount: orders.length,
        totalQuantity: orders.reduce((s, o) => s + o.quantity, 0),
        totalProduced: orders.reduce((s, o) => s + o.produced, 0),
        totalRemaining: orders.reduce((s, o) => s + o.remaining, 0),
        atRiskCount: orders.filter((o) => o.riskLevel === "AT_RISK" || o.riskLevel === "CRITICAL").length,
        orders,
      };
    }),
  };
}

import { ShipmentRisk } from "./analytics";

/**
 * AI explanation of a shipment-risk result.
 * Order: Groq -> Gemini -> rule-based text. Keys come only from env
 * (GROQ_API_KEY / GEMINI_API_KEY); without keys the rule text is returned.
 * The risk numbers themselves are always rule-based, never from the AI.
 */

function ruleExplanation(risk: ShipmentRisk, language: string): string {
  if (language === "bn" || language === "banglish") {
    const level = risk.riskLevel === "CRITICAL" ? "khub bipodjonok (CRITICAL)"
      : risk.riskLevel === "AT_RISK" ? "risk-e ache (AT_RISK)"
      : risk.riskLevel === "COMPLETED" ? "shesh hoye geche" : "thik pothe ache (ON_TRACK)";
    return `Order ${risk.orderNo} (${risk.styleCode || ""}) ekhon ${level}. Mot ${risk.quantity.toLocaleString()} pcs-er moddhe ${risk.produced.toLocaleString()} pcs hoyeche, baki ${risk.remaining.toLocaleString()} pcs. Protidin gor ${risk.avgDailyProduction.toLocaleString()} pcs kore hole aro ${risk.daysNeeded ?? "-"} din lagbe, kintu shipment-er baki matro ${risk.daysLeft} din (${risk.shipmentDate}). ${risk.suggestedAction}`;
  }
  return `Order ${risk.orderNo} (${risk.styleCode || ""} for ${risk.buyer || "buyer"}) is ${risk.riskLevel.replace("_", " ")}. ${risk.produced.toLocaleString()} of ${risk.quantity.toLocaleString()} pieces are done (${risk.progressPct}%), ${risk.remaining.toLocaleString()} remain. At the recent average of ${risk.avgDailyProduction.toLocaleString()} pcs/day it needs about ${risk.daysNeeded ?? "-"} more days, with ${risk.daysLeft} days left to shipment on ${risk.shipmentDate}. ${risk.suggestedAction}`;
}

async function fetchWithTimeout(url: string, init: RequestInit, ms = 9000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function promptFor(risk: ShipmentRisk, language: string): string {
  const lang = language === "bn" || language === "banglish"
    ? "Reply in simple Banglish (Roman Bengali mixed with English), as factory managers in Bangladesh speak."
    : "Reply in simple, clear English.";
  return [
    "You are a garment factory production advisor in Bangladesh.",
    "Explain this shipment risk to the factory manager in 4-6 short sentences and give the suggested action.",
    "Use ONLY the numbers given below; do not invent new numbers.",
    lang,
    "",
    `Order: ${risk.orderNo}, Style: ${risk.styleCode} ${risk.styleName}, Buyer: ${risk.buyer}, Line: ${risk.line}`,
    `Quantity: ${risk.quantity}, Produced: ${risk.produced} (${risk.progressPct}%), Remaining: ${risk.remaining}`,
    `Shipment date: ${risk.shipmentDate}, Days left: ${risk.daysLeft}`,
    `Average daily production (last 7 days): ${risk.avgDailyProduction} pcs/day`,
    `Days needed at current speed: ${risk.daysNeeded}, Required daily production: ${risk.requiredDailyProduction} pcs/day`,
    `Risk level: ${risk.riskLevel}`,
    `Rule-based suggested action: ${risk.suggestedAction}`,
  ].join("\n");
}

async function tryGroq(risk: ShipmentRisk, language: string): Promise<string | null> {
  const key = process.env.GROQ_API_KEY;
  if (!key) return null;
  try {
    const res = await fetchWithTimeout("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
        messages: [{ role: "user", content: promptFor(risk, language) }],
        temperature: 0.4,
        max_tokens: 400,
      }),
    });
    if (!res.ok) return null;
    const json: any = await res.json();
    const text = json?.choices?.[0]?.message?.content?.trim();
    return text || null;
  } catch {
    return null;
  }
}

async function tryGemini(risk: ShipmentRisk, language: string): Promise<string | null> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  try {
    const model = process.env.GEMINI_MODEL || "gemini-2.0-flash";
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ contents: [{ parts: [{ text: promptFor(risk, language) }] }] }),
      }
    );
    if (!res.ok) return null;
    const json: any = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.map((p: any) => p.text || "").join("").trim();
    return text || null;
  } catch {
    return null;
  }
}

export async function explainRisk(
  risk: ShipmentRisk,
  language = "en"
): Promise<{ explanation: string; source: "groq" | "gemini" | "rule-based" }> {
  const groq = await tryGroq(risk, language);
  if (groq) return { explanation: groq, source: "groq" };
  const gemini = await tryGemini(risk, language);
  if (gemini) return { explanation: gemini, source: "gemini" };
  return { explanation: ruleExplanation(risk, language), source: "rule-based" };
}

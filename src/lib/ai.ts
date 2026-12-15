import type { Env, LightProfile, PlantCareSuggestion } from "../types.js";
import { LIGHT_PROFILES, PLANT_PRESETS } from "./calibration.js";

const ALLOWED_MIMES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_BASE64_LEN = 5_500_000; // ~4 MB binary

const SYSTEM_PROMPT = `You are a botanist assistant for PlantPals, a smart soil moisture and light monitoring system.
Identify the houseplant in the photo and return ONLY valid JSON with these exact keys:
{
  "species": "Latin binomial name",
  "common_name": "Common name",
  "moisture_alert_pct": integer between 10 and 60,
  "moisture_ideal_min_pct": integer between 15 and 70,
  "moisture_ideal_max_pct": integer between 35 and 85,
  "light_profile": one of "low" | "indirect" | "bright_indirect" | "bright_direct",
  "lux_min": integer,
  "lux_max": integer,
  "care_notes": "1-2 concise sentences of practical indoor care advice",
  "confidence": number between 0 and 1
}`;

function normalizeSuggestion(raw: Record<string, unknown>): PlantCareSuggestion {
  const lpRaw = String(raw.light_profile || "indirect").trim().toLowerCase();
  const light_profile: LightProfile =
    lpRaw === "low" || lpRaw === "indirect" || lpRaw === "bright_indirect" || lpRaw === "bright_direct"
      ? lpRaw
      : "indirect";
  const lpDefaults = LIGHT_PROFILES[light_profile];
  const alertPct = Math.max(10, Math.min(60, Math.round(Number(raw.moisture_alert_pct) || 30)));
  const minPct = Math.max(alertPct, Math.min(70, Math.round(Number(raw.moisture_ideal_min_pct) || alertPct + 5)));
  const maxPct = Math.max(minPct + 10, Math.min(85, Math.round(Number(raw.moisture_ideal_max_pct) || 65)));
  const luxMin = Math.max(50, Math.min(30000, Math.round(Number(raw.lux_min) || lpDefaults.lux_min)));
  const luxMax = Math.max(luxMin + 200, Math.min(65000, Math.round(Number(raw.lux_max) || lpDefaults.lux_max)));

  return {
    species: String(raw.species || "Unknown species").trim().slice(0, 80),
    common_name: String(raw.common_name || "Houseplant").trim().slice(0, 60),
    moisture_alert_pct: alertPct,
    moisture_ideal_min_pct: minPct,
    moisture_ideal_max_pct: maxPct,
    light_profile,
    lux_min: luxMin,
    lux_max: luxMax,
    care_notes: String(raw.care_notes || "Water when the top layer of soil begins to dry.").trim().slice(0, 280),
    confidence: Math.max(0, Math.min(1, Number(raw.confidence) || 0.8)),
  };
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const cleaned = text.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface IdentifyPlantResult {
  ai_configured: boolean;
  provider: "gemini" | "openai" | "workers_ai" | null;
  suggestion: PlantCareSuggestion | null;
  presets: PlantCareSuggestion[];
  error?: string;
}

export async function identifyPlantFromImage(
  env: Env,
  opts: { imageBase64: string; mimeType: string }
): Promise<IdentifyPlantResult> {
  const mime = String(opts.mimeType || "image/jpeg").toLowerCase().trim();
  if (!ALLOWED_MIMES.has(mime)) {
    return {
      ai_configured: true,
      provider: null,
      suggestion: null,
      presets: PLANT_PRESETS,
      error: "Unsupported image format. Use JPEG, PNG, or WebP.",
    };
  }
  const b64 = String(opts.imageBase64 || "").replace(/^data:[^;]+;base64,/, "").trim();
  if (!b64 || b64.length > MAX_BASE64_LEN) {
    return {
      ai_configured: true,
      provider: null,
      suggestion: null,
      presets: PLANT_PRESETS,
      error: "Image is empty or exceeds 4 MB limit.",
    };
  }

  const geminiKey = String(env.GEMINI_API_KEY || "").trim();
  if (geminiKey) {
    try {
      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
          geminiKey
        )}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: SYSTEM_PROMPT },
                  { inline_data: { mime_type: mime, data: b64 } },
                ],
              },
            ],
            generationConfig: { response_mime_type: "application/json" },
          }),
        }
      );
      if (resp.ok) {
        const data = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
        const parsed = extractJsonObject(text);
        if (parsed) {
          return {
            ai_configured: true,
            provider: "gemini",
            suggestion: normalizeSuggestion(parsed),
            presets: PLANT_PRESETS,
          };
        }
      }
    } catch {
      // Fall through to next provider
    }
  }

  const openaiKey = String(env.OPENAI_API_KEY || "").trim();
  if (openaiKey) {
    try {
      const resp = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openaiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: SYSTEM_PROMPT },
            {
              role: "user",
              content: [
                { type: "text", text: "Identify this plant and suggest PlantPals care thresholds." },
                { type: "image_url", image_url: { url: `data:${mime};base64,${b64}` } },
              ],
            },
          ],
          max_tokens: 400,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = data.choices?.[0]?.message?.content || "";
        const parsed = extractJsonObject(text);
        if (parsed) {
          return {
            ai_configured: true,
            provider: "openai",
            suggestion: normalizeSuggestion(parsed),
            presets: PLANT_PRESETS,
          };
        }
      }
    } catch {
      // Fall through to Workers AI
    }
  }

  if (env.AI) {
    try {
      const bin = atob(b64);
      const bytes = new Array<number>(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const res = (await env.AI.run("@cf/meta/llama-3.2-11b-vision-instruct", {
        prompt: `${SYSTEM_PROMPT}\nIdentify this houseplant.`,
        image: bytes,
      })) as { response?: string };
      const parsed = extractJsonObject(res?.response || "");
      if (parsed) {
        return {
          ai_configured: true,
          provider: "workers_ai",
          suggestion: normalizeSuggestion(parsed),
          presets: PLANT_PRESETS,
        };
      }
    } catch {
      // Fall through to graceful degradation
    }
  }

  return {
    ai_configured: false,
    provider: null,
    suggestion: null,
    presets: PLANT_PRESETS,
  };
}

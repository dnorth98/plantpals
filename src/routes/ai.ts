import { identifyPlantFromImage } from "../lib/ai.js";
import { LIGHT_PROFILES, PLANT_PRESETS } from "../lib/calibration.js";
import { errorResponse, jsonResponse } from "../lib/http.js";
import type { Env } from "../types.js";

export async function handleAiRoutes(
  request: Request,
  env: Env,
  path: string,
  method: string
): Promise<Response | null> {
  if (path === "/api/plant-presets" && method === "GET") {
    return jsonResponse({
      presets: PLANT_PRESETS,
      light_profiles: LIGHT_PROFILES,
    });
  }

  if (path === "/api/ai/identify-plant" && method === "POST") {
    let imageBase64 = "";
    let mimeType = "image/jpeg";

    const ct = (request.headers.get("Content-Type") || "").toLowerCase();
    if (ct.includes("application/json")) {
      let body: Record<string, unknown> = {};
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return errorResponse("Invalid JSON body", 400);
      }
      const dataUrl = String(body.image_data_url || body.image_base64 || "").trim();
      const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i);
      if (match) {
        mimeType = match[1].toLowerCase();
        imageBase64 = match[2];
      } else {
        imageBase64 = dataUrl;
        if (body.mime_type) mimeType = String(body.mime_type);
      }
    } else if (ct.includes("multipart/form-data")) {
      const form = await request.formData();
      const rawFile: unknown = form.get("image");
      if (
        !rawFile ||
        typeof rawFile !== "object" ||
        !("arrayBuffer" in rawFile) ||
        typeof (rawFile as { arrayBuffer?: unknown }).arrayBuffer !== "function"
      ) {
        return errorResponse("Multipart field 'image' is required", 400);
      }
      const file = rawFile as { type?: string; arrayBuffer: () => Promise<ArrayBuffer> };
      mimeType = file.type || "image/jpeg";
      const buf = new Uint8Array(await file.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
      imageBase64 = btoa(bin);
    } else {
      return errorResponse("Send JSON { image_data_url } or multipart/form-data", 400);
    }

    const result = await identifyPlantFromImage(env, { imageBase64, mimeType });
    if (result.error) {
      return errorResponse(result.error, 400);
    }
    return jsonResponse(result);
  }

  return null;
}

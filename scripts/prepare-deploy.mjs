import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const d1Id = String(process.env.CLOUDFLARE_D1_ID || "").trim();
if (!d1Id) {
  console.error("ERROR: CLOUDFLARE_D1_ID environment variable is required to build wrangler.deploy.toml");
  process.exit(1);
}

let toml = fs.readFileSync(path.join(ROOT, "wrangler.toml"), "utf8");
toml = toml.replace(
  /database_id\s*=\s*"00000000-0000-0000-0000-000000000000"/,
  `database_id = "${d1Id}"`
);

const r2Bucket = String(process.env.CLOUDFLARE_R2_BUCKET || "").trim();
if (r2Bucket) {
  toml += `\n[[r2_buckets]]\nbinding = "PHOTOS"\nbucket_name = "${r2Bucket}"\n`;
}

if (String(process.env.CLOUDFLARE_AI_ENABLED || "").toLowerCase() === "true") {
  toml += `\n[ai]\nbinding = "AI"\n`;
}

fs.writeFileSync(path.join(ROOT, "wrangler.deploy.toml"), toml, "utf8");
console.log(`Prepared wrangler.deploy.toml (D1=${d1Id}, R2=${r2Bucket || "disabled"})`);

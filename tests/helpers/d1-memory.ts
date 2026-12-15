import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import initSqlJs, { type Database, type SqlValue } from "sql.js";
import worker from "../../src/index.js";
import type { Env } from "../../src/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "..", "..", "migrations");
const MIGRATION_SQL_LIST = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort()
  .map((f) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8"));

let sqlJsPromise: ReturnType<typeof initSqlJs> | null = null;
function getSqlJs() {
  if (!sqlJsPromise) sqlJsPromise = initSqlJs();
  return sqlJsPromise;
}

class MemoryPreparedStatement {
  private params: SqlValue[] = [];
  constructor(private db: Database, private sql: string) {}

  bind(...values: unknown[]): D1PreparedStatement {
    this.params = values.map((v) => (v === undefined ? null : (v as SqlValue)));
    return this as unknown as D1PreparedStatement;
  }

  async first<T = unknown>(colName?: string): Promise<T | null> {
    const stmt = this.db.prepare(this.sql);
    try {
      stmt.bind(this.params);
      if (!stmt.step()) return null;
      const row = stmt.getAsObject() as Record<string, unknown>;
      if (colName) return (row[colName] as T) ?? null;
      return row as T;
    } finally {
      stmt.free();
    }
  }

  async all<T = unknown>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    const results: T[] = [];
    try {
      stmt.bind(this.params);
      while (stmt.step()) {
        results.push(stmt.getAsObject() as T);
      }
    } finally {
      stmt.free();
    }
    return {
      results,
      success: true,
      meta: { duration: 0, changes: 0, last_row_id: 0, changed_db: false, size_after: 0, rows_read: results.length, rows_written: 0 },
    } as D1Result<T>;
  }

  async run<T = unknown>(): Promise<D1Result<T>> {
    const stmt = this.db.prepare(this.sql);
    try {
      stmt.bind(this.params);
      stmt.step();
    } finally {
      stmt.free();
    }
    const changes = this.db.getRowsModified();
    return {
      results: [] as T[],
      success: true,
      meta: { duration: 0, changes, last_row_id: 0, changed_db: changes > 0, size_after: 0, rows_read: 0, rows_written: changes },
    } as D1Result<T>;
  }

  async raw<T = unknown[]>(): Promise<T[]> {
    const { results } = await this.all<Record<string, unknown>>();
    return results.map((r) => Object.values(r)) as T[];
  }
}

export async function createTestEnv(): Promise<{ env: Env; db: Database }> {
  const SQL = await getSqlJs();
  const sqlDb = new SQL.Database();
  sqlDb.run("PRAGMA foreign_keys = ON;");
  for (const sql of MIGRATION_SQL_LIST) {
    sqlDb.run(sql);
  }

  const d1 = {
    prepare(query: string) {
      return new MemoryPreparedStatement(sqlDb, query) as unknown as D1PreparedStatement;
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const out: D1Result<T>[] = [];
      for (const s of statements) {
        out.push(await s.run<T>());
      }
      return out;
    },
    async exec(query: string): Promise<D1ExecResult> {
      sqlDb.run(query);
      return { count: 1, duration: 0 };
    },
    async dump(): Promise<ArrayBuffer> {
      return sqlDb.export().buffer as ArrayBuffer;
    },
  } as unknown as D1Database;

  const r2Store = new Map<string, { body: Uint8Array; contentType: string }>();
  const r2 = {
    async put(key: string, value: ArrayBuffer | ArrayBufferView, opts?: { httpMetadata?: { contentType?: string } }) {
      const bytes =
        value instanceof Uint8Array
          ? value
          : ArrayBuffer.isView(value)
          ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
          : new Uint8Array(value);
      r2Store.set(key, {
        body: bytes,
        contentType: opts?.httpMetadata?.contentType || "application/octet-stream",
      });
    },
    async get(key: string) {
      const item = r2Store.get(key);
      if (!item) return null;
      return {
        body: item.body,
        httpMetadata: { contentType: item.contentType },
      };
    },
    async delete(key: string) {
      r2Store.delete(key);
    },
  } as unknown as R2Bucket;

  const env: Env = {
    DB: d1,
    PHOTOS: r2,
    COOKIE_SECRET: "test-cookie-secret-32-chars-minimum",
    APP_URL: "https://plantpals.fromthenorth.ca",
  };

  return { env, db: sqlDb };
}

export class TestClient {
  public cookie = "";
  constructor(private env: Env) {}

  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const url = path.startsWith("http") ? path : `https://plantpals.fromthenorth.ca${path}`;
    const headers = new Headers(init.headers || {});
    if (this.cookie && !headers.has("Cookie")) {
      headers.set("Cookie", this.cookie);
    }
    if (init.body && typeof init.body === "string" && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const req = new Request(url, { ...init, headers });
    const ctx = {
      waitUntil: (p: Promise<unknown>) => {
        void p;
      },
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const res = await worker.fetch(req, this.env, ctx);
    const setCookie = res.headers.get("Set-Cookie");
    if (setCookie) {
      this.cookie = setCookie.split(";")[0];
    }
    return res;
  }

  async json<T = Record<string, unknown>>(path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
    const res = await this.fetch(path, init);
    const data = (await res.json()) as T;
    return { status: res.status, data };
  }
}

export async function runScheduled(env: Env): Promise<void> {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => {
      pending.push(p);
    },
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  await worker.scheduled({} as ScheduledController, env, ctx);
  await Promise.all(pending);
}

import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { Client } from "pg";
import { AppError, ErrorCodes } from "@/lib/api/errors";
import { hashPassword } from "@/lib/auth/password";
import {
  buildConfig,
  getDataRoot,
  reloadConfig,
  writeConfigAtomic,
} from "@/lib/config";
import { resetDb } from "@/lib/db";
import { runMigrations } from "@/lib/db/migrate";
import { DEFAULT_USER_PERMISSIONS } from "@/lib/db/schema";
import type { DatabaseConfig } from "@/lib/config/schema";
import type { DbConnectionInput, InitInput } from "./schema";

const REQUIRED_EXTENSIONS = ["vector", "pg_trgm", "citext"] as const;
const BUSINESS_TABLES = [
  "organizations",
  "users",
  "blobs",
  "assets",
  "jobs",
  "search_logs",
];
const SETUP_LOCK_KEY = 721031554;

export type DatabaseProbe = {
  ok: boolean;
  error: string | null;
  databaseExists: boolean;
  canCreateDatabase: boolean;
  serverVersion: string | null;
  extensions: { vector: string | null; pg_trgm: string | null; citext: string | null };
  canCreateExtensions: boolean;
  existingTables: string[];
  hasExistingData: boolean;
};

function toDatabaseConfig(input: DbConnectionInput): DatabaseConfig {
  return { ...input, poolMax: 10 };
}

function clientConfig(input: DbConnectionInput, database = input.name) {
  return {
    host: input.host,
    port: input.port,
    database,
    user: input.user,
    password: input.password,
    ssl: input.ssl ? { rejectUnauthorized: false } : false,
    connectionTimeoutMillis: 6000,
    application_name: "mediahub-setup",
  } as const;
}

function errorMessage(error: unknown): string {
  const e = error as { message?: string; code?: string };
  return e?.message ?? String(error);
}

async function tryExtensions(client: Client): Promise<boolean> {
  await client.query("BEGIN");
  try {
    for (const ext of REQUIRED_EXTENSIONS) {
      await client.query(`CREATE EXTENSION IF NOT EXISTS ${ext}`);
    }
    return true;
  } catch {
    return false;
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
  }
}

export async function probeDatabase(
  input: DbConnectionInput,
): Promise<DatabaseProbe> {
  const empty: DatabaseProbe = {
    ok: false,
    error: null,
    databaseExists: false,
    canCreateDatabase: false,
    serverVersion: null,
    extensions: { vector: null, pg_trgm: null, citext: null },
    canCreateExtensions: false,
    existingTables: [],
    hasExistingData: false,
  };

  const client = new Client(clientConfig(input));
  try {
    await client.connect();
  } catch (error) {
    const code = (error as { code?: string }).code;
    await client.end().catch(() => undefined);

    if (code === "3D000") {
      const maintenance = new Client(clientConfig(input, "postgres"));
      try {
        await maintenance.connect();
        const role = await maintenance.query<{ can_create: boolean }>(
          "select (rolsuper or rolcreatedb) as can_create from pg_roles where rolname = current_user",
        );
        return {
          ...empty,
          error: "目标数据库不存在",
          canCreateDatabase: Boolean(role.rows[0]?.can_create),
        };
      } catch (maintError) {
        return {
          ...empty,
          error: `数据库不存在，且无法连接维护库：${errorMessage(maintError)}`,
        };
      } finally {
        await maintenance.end().catch(() => undefined);
      }
    }

    return { ...empty, error: errorMessage(error) };
  }

  try {
    const version = await client.query<{ server_version: string }>(
      "show server_version",
    );
    const extRows = await client.query<{ extname: string; extversion: string }>(
      "select extname, extversion from pg_extension where extname = any($1)",
      [REQUIRED_EXTENSIONS as unknown as string[]],
    );
    const extensions = { vector: null, pg_trgm: null, citext: null } as DatabaseProbe["extensions"];
    for (const row of extRows.rows) {
      if (row.extname in extensions) {
        extensions[row.extname as keyof typeof extensions] = row.extversion;
      }
    }

    const tableRows = await client.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' and tablename = any($1)",
      [BUSINESS_TABLES],
    );
    const existingTables = tableRows.rows.map((r) => r.tablename);

    let hasExistingData = false;
    if (existingTables.includes("organizations")) {
      const count = await client.query<{ c: string }>(
        "select count(*)::text as c from organizations",
      );
      hasExistingData = Number(count.rows[0]?.c ?? 0) > 0;
    }

    const canCreateExtensions = await tryExtensions(client);

    return {
      ok: true,
      error: null,
      databaseExists: true,
      canCreateDatabase: false,
      serverVersion: version.rows[0]?.server_version ?? null,
      extensions,
      canCreateExtensions,
      existingTables,
      hasExistingData,
    };
  } catch (error) {
    return { ...empty, databaseExists: true, error: errorMessage(error) };
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function createDatabase(input: DbConnectionInput): Promise<void> {
  const maintenance = new Client(clientConfig(input, "postgres"));
  await maintenance.connect();
  try {
    const identifier = `"${input.name.replace(/"/g, '""')}"`;
    await maintenance.query(`CREATE DATABASE ${identifier}`);
  } finally {
    await maintenance.end().catch(() => undefined);
  }
}

export type InitResult = {
  username: string;
  orgId: string;
  orgName: string;
};

export async function initializeSystem(
  input: InitInput,
  baseUrl: string,
): Promise<InitResult> {
  let probe = await probeDatabase(input.database);

  if (!probe.databaseExists) {
    if (!probe.canCreateDatabase) {
      throw new AppError(
        ErrorCodes.BAD_REQUEST,
        "目标数据库不存在，且当前用户没有 CREATEDB 权限，请先手动创建数据库",
      );
    }
    await createDatabase(input.database);
    probe = await probeDatabase(input.database);
  }

  if (!probe.ok) {
    throw new AppError(
      ErrorCodes.BAD_REQUEST,
      `数据库连接失败：${probe.error ?? "未知错误"}`,
    );
  }

  const missing = REQUIRED_EXTENSIONS.filter((ext) => !probe.extensions[ext]);
  if (missing.length > 0 && !probe.canCreateExtensions) {
    throw new AppError(
      ErrorCodes.BAD_REQUEST,
      `缺少扩展 ${missing.join(", ")}，且当前数据库用户无权限创建。请让 DBA 执行：` +
        missing.map((ext) => `CREATE EXTENSION ${ext};`).join(" "),
    );
  }

  if (probe.hasExistingData) {
    throw new AppError(
      ErrorCodes.BAD_REQUEST,
      "该数据库已存在组织数据，不能重复初始化。请使用空数据库，或手动清理后重试",
    );
  }

  const lock = new Client(clientConfig(input.database));
  await lock.connect();
  try {
    await lock.query("select pg_advisory_lock($1)", [SETUP_LOCK_KEY]);

    for (const ext of REQUIRED_EXTENSIONS) {
      if (!probe.extensions[ext]) {
        await lock.query(`CREATE EXTENSION IF NOT EXISTS ${ext}`);
      }
    }

    await runMigrations(toDatabaseConfig(input.database));

    const existing = await lock.query<{ c: string }>(
      "select count(*)::text as c from organizations",
    );
    if (Number(existing.rows[0]?.c ?? 0) > 0) {
      throw new AppError(
        ErrorCodes.BAD_REQUEST,
        "初始化过程中检测到已有组织数据，已中止",
      );
    }

    const orgId = randomUUID();
    const userId = randomUUID();
    const passwordHash = await hashPassword(input.admin.password);
    const orgName = input.org.name;

    await lock.query("BEGIN");
    try {
      await lock.query(
        `insert into organizations (id, name, parent_id, path, depth, status, created_by)
         values ($1, $2, null, $3, 0, 'active', null)`,
        [orgId, orgName, `/${orgId}/`],
      );
      await lock.query(
        `insert into users
          (id, username, password_hash, display_name, org_id, role, permissions,
           status, must_change_password, token_version, created_by)
         values ($1, $2, $3, $4, $5, 'admin', $6::jsonb, 'active', false, 0, null)`,
        [
          userId,
          input.admin.username,
          passwordHash,
          input.admin.displayName,
          orgId,
          JSON.stringify(DEFAULT_USER_PERMISSIONS),
        ],
      );
      await lock.query("COMMIT");
    } catch (error) {
      await lock.query("ROLLBACK").catch(() => undefined);
      throw error;
    }

    const base = buildConfig({});
    const ai = input.ai;
    const config = buildConfig({
      initialized: true,
      initializedAt: new Date().toISOString(),
      database: toDatabaseConfig(input.database),
      app: { ...base.app, baseUrl },
      auth: {
        ...base.auth,
        jwtAccessSecret: randomBytes(48).toString("base64url"),
        jwtRefreshSecret: randomBytes(48).toString("base64url"),
      },
      ai: ai
        ? {
            ...base.ai,
            baseUrl: ai.baseUrl,
            apiKey: ai.apiKey,
            model: ai.model,
            embedModel: ai.embedModel,
            embedBaseUrl: ai.embedBaseUrl,
            embedApiKey: ai.embedApiKey,
            embeddingEnabled: ai.embeddingEnabled && Boolean(ai.embedModel),
          }
        : base.ai,
    });

    writeConfigAtomic(config);
    reloadConfig();
    resetDb();

    for (const dir of ["media", "tmp", "logs"]) {
      mkdirSync(resolve(getDataRoot(), dir), { recursive: true, mode: 0o755 });
    }

    return { username: input.admin.username, orgId, orgName };
  } finally {
    await lock.query("select pg_advisory_unlock($1)", [SETUP_LOCK_KEY]).catch(
      () => undefined,
    );
    await lock.end().catch(() => undefined);
  }
}

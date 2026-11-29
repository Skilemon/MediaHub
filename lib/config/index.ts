import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import exampleConfig from "../../config.example.json";
import {
  appConfigSchema,
  formatZodError,
  type AppConfig,
} from "./schema";

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

let cached: AppConfig | null = null;
let cachedPath: string | null = null;
let cachedMtimeMs = 0;

export function getDataRoot(): string {
  return resolve(process.env.DATA_DIR || "/data");
}

export function getConfigPath(): string {
  return resolve(
    process.env.CONFIG_PATH || resolve(getDataRoot(), "config", "config.json"),
  );
}

export function getMediaRoot(): string {
  const cfg = getConfig();
  const root = isAbsolute(cfg.storage.root)
    ? cfg.storage.root
    : resolve(process.cwd(), cfg.storage.root);
  return resolve(root, "media");
}

export function getTmpRoot(): string {
  const cfg = getConfig();
  const root = isAbsolute(cfg.storage.root)
    ? cfg.storage.root
    : resolve(process.cwd(), cfg.storage.root);
  return resolve(root, "tmp");
}

export function getLogRoot(): string {
  const cfg = getConfig();
  const root = isAbsolute(cfg.storage.root)
    ? cfg.storage.root
    : resolve(process.cwd(), cfg.storage.root);
  return resolve(root, "logs");
}

function interpolate(value: unknown, path: string[] = []): unknown {
  if (typeof value === "string") {
    return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_m, name: string) => {
      const env = process.env[name];
      if (env === undefined) {
        throw new ConfigError(
          `配置 ${path.join(".") || "(root)"} 引用了未定义的环境变量 ${name}`,
        );
      }
      return env;
    });
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => interpolate(item, [...path, String(i)]));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        interpolate(v, [...path, k]),
      ]),
    );
  }
  return value;
}

function normalizeLegacyConfig(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const clone = JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
  const ai = clone.ai;
  if (ai && typeof ai === "object") {
    const section = ai as Record<string, unknown>;
    if (section.model === undefined) {
      section.model =
        typeof section.visionModel === "string"
          ? section.visionModel
          : typeof section.textModel === "string"
            ? section.textModel
            : "";
    }
    delete section.visionModel;
    delete section.textModel;
    delete section.jsonMode;
    delete section.imageInput;
  }
  return clone;
}

function assertPermissions(file: string, initialized: boolean) {
  if (process.platform === "win32") return;
  const mode = statSync(file).mode & 0o777;
  if (initialized && (mode & 0o077) !== 0) {
    throw new ConfigError(
      `配置文件权限过宽（${mode.toString(8)}），请执行：chmod 600 ${file}`,
    );
  }
}

export function ensureConfigFile(): string {
  const file = getConfigPath();
  if (existsSync(file)) return file;

  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const base = JSON.parse(JSON.stringify(exampleConfig)) as Record<string, unknown>;
  base.storage = {
    ...(base.storage as Record<string, unknown>),
    root: getDataRoot(),
  };
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(base, null, 2), { mode: 0o600 });
  renameSync(tmp, file);
  chmodSync(file, 0o600);
  return file;
}

export function loadConfig(force = false): AppConfig {
  const file = getConfigPath();
  ensureConfigFile();
  const mtimeMs = statSync(file).mtimeMs;
  if (!force && cached && cachedPath === file && cachedMtimeMs === mtimeMs) {
    return cached;
  }

  const raw = readFileSync(file, "utf8");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new ConfigError(
      `配置文件不是合法 JSON：${(error as Error).message}`,
    );
  }

  const withEnv = interpolate(normalizeLegacyConfig(json));
  const parsed = appConfigSchema.safeParse(withEnv);
  if (!parsed.success) {
    throw new ConfigError(`配置校验失败：${formatZodError(parsed.error)}`);
  }

  assertPermissions(file, parsed.data.initialized);
  cached = parsed.data;
  cachedPath = file;
  cachedMtimeMs = mtimeMs;
  return parsed.data;
}

export function getConfig(): AppConfig {
  return loadConfig();
}

export function isInitialized(): boolean {
  try {
    return loadConfig().initialized;
  } catch {
    return false;
  }
}

export function getConfigError(): string | null {
  try {
    loadConfig();
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

export function reloadConfig(): AppConfig {
  return loadConfig(true);
}

export function clearConfigCache() {
  cached = null;
  cachedPath = null;
  cachedMtimeMs = 0;
}

export function buildConfig(
  overrides: Partial<AppConfig> & {
    database?: Partial<AppConfig["database"]>;
    auth?: Partial<AppConfig["auth"]>;
  },
): AppConfig {
  const base = JSON.parse(JSON.stringify(exampleConfig)) as AppConfig;
  base.storage.root = getDataRoot();
  const merged: AppConfig = {
    ...base,
    ...overrides,
    database: { ...base.database, ...(overrides.database ?? {}) },
    auth: { ...base.auth, ...(overrides.auth ?? {}) },
  };
  return appConfigSchema.parse(merged);
}

export function writeConfigAtomic(config: AppConfig): string {
  const parsed = appConfigSchema.parse(config);
  const file = getConfigPath();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(parsed, null, 2), { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
    chmodSync(file, 0o600);
  } finally {
    if (existsSync(tmp)) rmSync(tmp, { force: true });
  }
  reloadConfig();
  return file;
}

/** Strip secrets before sending config to the browser. */
export function redactConfig(config: AppConfig) {
  return {
    ...config,
    database: { ...config.database, password: config.database.password ? "******" : "" },
    auth: {
      ...config.auth,
      jwtAccessSecret: config.auth.jwtAccessSecret ? "******" : "",
      jwtRefreshSecret: config.auth.jwtRefreshSecret ? "******" : "",
    },
    ai: {
      ...config.ai,
      apiKey: config.ai.apiKey ? "******" : "",
      embedApiKey: config.ai.embedApiKey ? "******" : "",
    },
  };
}

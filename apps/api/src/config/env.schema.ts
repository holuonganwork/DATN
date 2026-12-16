import { z } from "zod";
import { pickRedisUrl } from "./heroku-env";

const DEFAULT_DEV_DB = "postgresql://certuser:certdb@localhost:5433/certchain_dev?schema=public";
const DEFAULT_DEV_SIGNING_KEY = ["dev", "jwt", "signing", "key", "local", "32b"].join("-");

const parseOptionalBoolean = (value: unknown): unknown => {
  if (value === undefined || value === null || typeof value === "boolean") {
    return value === null ? undefined : value;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "") return undefined;
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return value;
};

const parseTrustProxy = (value: unknown): unknown => {
  if (value === undefined || value === null || typeof value === "boolean") {
    return value === null ? undefined : value;
  }
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "" || normalized === "false") return false;
    if (normalized === "true") return true;
    if (/^[1-9]\d*$/.test(normalized)) {
      return Number(normalized);
    }
  }
  return value;
};

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().min(1).default(DEFAULT_DEV_DB),
  JWT_SIGNING_KEY: z.string().min(16).default(DEFAULT_DEV_SIGNING_KEY),
  JWT_EXPIRES_IN: z
    .string()
    .trim()
    .regex(
      /^[1-9]\d*[smhd]$/i,
      "JWT_EXPIRES_IN must specify a positive integer with unit s, m, h, or d (e.g. 120s, 8h)",
    )
    .default("8h"),
  ANCHOR_CHAIN_ID: z.coerce.number().int().positive().default(31337),
  ANCHOR_REGISTRY_ADDRESS: z
    .string()
    .regex(/^0x[a-fA-F0-9]{40}$/)
    .default("0x0000000000000000000000000000000000000000"),
  WEB_ORIGIN: z.string().min(1).default("http://localhost:5173"),
  ISSUANCE_MODE: z.enum(["offchain", "mock", "evm"]).default("offchain"),
  EVM_RPC_URL: z.string().trim().url().optional(),
  EVM_RPC_TIMEOUT_MS: z.coerce.number().int().positive().max(60000).default(10000),
  REDIS_URL: z.string().trim().url().optional(),
  WORKER_HEALTH_URL: z.string().trim().url().optional(),
  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().min(1).default("./storage-data"),
  PUBLIC_VERIFY_BASE_URL: z.string().trim().url().default("http://localhost:5173"),
  S3_ENDPOINT: z.string().trim().url().optional(),
  S3_BUCKET: z.string().trim().min(1).optional(),
  S3_REGION: z.string().trim().min(1).default("us-east-1"),
  S3_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
  S3_SECRET_KEY: z.string().trim().min(1).optional(),
  ENABLE_SWAGGER: z.preprocess(parseOptionalBoolean, z.boolean().optional()),
  TRUST_PROXY: z.preprocess(
    parseTrustProxy,
    z.union([z.boolean(), z.number().int().positive()]).default(false),
  ),
  AUTH_COOKIE_SAME_SITE: z.enum(["lax", "strict", "none"]).default("lax"),
  WEB_DIST_DIR: z.string().trim().min(1).optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export const validateEnv = (raw: Record<string, unknown>): AppEnv => {
  const normalizedRaw = {
    ...raw,
    EVM_RPC_URL:
      typeof raw.EVM_RPC_URL === "string" && raw.EVM_RPC_URL.trim() === ""
        ? undefined
        : raw.EVM_RPC_URL,
    REDIS_URL: pickRedisUrl(raw),
    WORKER_HEALTH_URL:
      typeof raw.WORKER_HEALTH_URL === "string" && raw.WORKER_HEALTH_URL.trim() === ""
        ? undefined
        : raw.WORKER_HEALTH_URL,
    WEB_DIST_DIR:
      typeof raw.WEB_DIST_DIR === "string" && raw.WEB_DIST_DIR.trim() === ""
        ? undefined
        : raw.WEB_DIST_DIR,
    S3_ENDPOINT:
      typeof raw.S3_ENDPOINT === "string" && raw.S3_ENDPOINT.trim() === ""
        ? undefined
        : raw.S3_ENDPOINT,
    S3_BUCKET:
      typeof raw.S3_BUCKET === "string" && raw.S3_BUCKET.trim() === "" ? undefined : raw.S3_BUCKET,
    S3_ACCESS_KEY_ID:
      typeof raw.S3_ACCESS_KEY_ID === "string" && raw.S3_ACCESS_KEY_ID.trim() === ""
        ? undefined
        : raw.S3_ACCESS_KEY_ID,
    S3_SECRET_KEY:
      typeof raw.S3_SECRET_KEY === "string" && raw.S3_SECRET_KEY.trim() === ""
        ? undefined
        : raw.S3_SECRET_KEY,
  };
  const parsed = envSchema.safeParse(normalizedRaw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }

  if (parsed.data.ISSUANCE_MODE === "evm") {
    if (!parsed.data.EVM_RPC_URL) {
      throw new Error(
        "Invalid environment configuration: EVM_RPC_URL is required when ISSUANCE_MODE=evm",
      );
    }
    if (parsed.data.ANCHOR_REGISTRY_ADDRESS.toLowerCase() === ZERO_ADDRESS) {
      throw new Error(
        "Invalid environment configuration: ANCHOR_REGISTRY_ADDRESS cannot be the zero address when ISSUANCE_MODE=evm",
      );
    }
  }

  if (parsed.data.NODE_ENV === "production") {
    const rawDbUrl = typeof raw.DATABASE_URL === "string" ? raw.DATABASE_URL.trim() : "";
    if (!rawDbUrl || rawDbUrl === DEFAULT_DEV_DB) {
      throw new Error(
        "Invalid environment configuration: DATABASE_URL must be explicitly provided and cannot use the dev default in production",
      );
    }

    const rawSigningKey = typeof raw.JWT_SIGNING_KEY === "string" ? raw.JWT_SIGNING_KEY.trim() : "";
    if (!rawSigningKey || rawSigningKey.length < 32 || rawSigningKey === DEFAULT_DEV_SIGNING_KEY) {
      throw new Error(
        "Invalid environment configuration: JWT_SIGNING_KEY must be at least 32 characters and cannot use the dev default in production",
      );
    }
  }

  if (parsed.data.AUTH_COOKIE_SAME_SITE === "none" && parsed.data.NODE_ENV !== "production") {
    throw new Error(
      "Invalid environment configuration: AUTH_COOKIE_SAME_SITE=none requires NODE_ENV=production (HTTPS Secure cookies)",
    );
  }

  return parsed.data;
};

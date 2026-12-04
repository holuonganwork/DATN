import { z } from "zod";

const DEFAULT_DEV_DB = "postgresql://certuser:certdb@localhost:5433/certchain_dev?schema=public";
const DEFAULT_DEV_SIGNING_KEY = ["dev", "jwt", "signing", "key", "local", "32b"].join("-");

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

  return parsed.data;
};

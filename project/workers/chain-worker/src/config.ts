import { z } from "zod";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export const workerEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().trim().url().default("redis://127.0.0.1:6379"),
  ISSUANCE_MODE: z.enum(["mock", "evm"]).default("evm"),
  ANCHOR_CHAIN_ID: z.coerce.number().int().positive().default(31337),
  ANCHOR_REGISTRY_ADDRESS: z
    .string()
    .regex(/^0x[a-fA-F0-9]{40}$/)
    .default(ZERO_ADDRESS),
  EVM_RPC_URL: z.string().trim().url().optional(),
  EVM_RPC_TIMEOUT_MS: z.coerce.number().int().positive().max(60000).default(10000),
  WORKER_HEALTH_PORT: z.coerce.number().int().positive().max(65535).default(3001),
  INDEXER_POLL_INTERVAL_MS: z.coerce.number().int().min(200).max(60000).default(3000),
  INDEXER_BLOCK_CHUNK_SIZE: z.coerce.number().int().min(1).max(5000).default(500),
  WORKER_MAX_RETRIES: z.coerce.number().int().min(1).max(20).default(5),
  WORKER_RETRY_BACKOFF_MS: z.coerce.number().int().min(100).max(60000).default(1000),
});

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function validateWorkerEnv(raw: Record<string, unknown>): WorkerEnv {
  const normalized = {
    ...raw,
    EVM_RPC_URL:
      typeof raw.EVM_RPC_URL === "string" && raw.EVM_RPC_URL.trim() === ""
        ? undefined
        : raw.EVM_RPC_URL,
  };
  const parsed = workerEnvSchema.safeParse(normalized);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid worker environment configuration: ${details}`);
  }
  if (parsed.data.ISSUANCE_MODE === "evm") {
    if (!parsed.data.EVM_RPC_URL) {
      throw new Error("Invalid worker configuration: EVM_RPC_URL is required when ISSUANCE_MODE=evm");
    }
    if (parsed.data.ANCHOR_REGISTRY_ADDRESS.toLowerCase() === ZERO_ADDRESS) {
      throw new Error(
        "Invalid worker configuration: ANCHOR_REGISTRY_ADDRESS cannot be zero address when ISSUANCE_MODE=evm",
      );
    }
  }
  return parsed.data;
}

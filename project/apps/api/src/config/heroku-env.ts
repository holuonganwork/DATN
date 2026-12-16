import type { RedisOptions } from "ioredis";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** Appends Prisma-compatible TLS params on Heroku Postgres dynos when not already set. */
export const normalizeHerokuDatabaseUrl = (
  rawUrl: string | undefined,
  isHerokuDyno: boolean,
): string | undefined => {
  if (!rawUrl || !isHerokuDyno) {
    return rawUrl;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return rawUrl;
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    return rawUrl;
  }
  if (LOCAL_HOSTS.has(parsed.hostname.toLowerCase())) {
    return rawUrl;
  }

  if (!parsed.searchParams.has("sslmode")) {
    parsed.searchParams.set("sslmode", "require");
  }
  if (!parsed.searchParams.has("sslaccept")) {
    parsed.searchParams.set("sslaccept", "accept_invalid_certs");
  }
  return parsed.toString();
};

/** Prefers Heroku's REDIS_TLS_URL over plain REDIS_URL when both exist. */
export const pickRedisUrl = (raw: Record<string, unknown>): unknown => {
  const tlsUrl = raw.REDIS_TLS_URL;
  if (typeof tlsUrl === "string" && tlsUrl.trim() !== "") {
    return tlsUrl;
  }
  const plainUrl = raw.REDIS_URL;
  if (typeof plainUrl === "string" && plainUrl.trim() === "") {
    return undefined;
  }
  return plainUrl;
};

/** Builds ioredis options supporting Heroku Key-Value Store self-signed TLS (rediss://). */
export const buildRedisConnectionOptions = (redisUrl: string): RedisOptions => {
  const options: RedisOptions = {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: true,
  };
  if (redisUrl.trim().toLowerCase().startsWith("rediss://")) {
    options.tls = { rejectUnauthorized: false };
  }
  return options;
};

import assert from "node:assert/strict";
import test from "node:test";
import {
  buildWorkerRedisOptions,
  normalizeWorkerDatabaseUrl,
  validateWorkerEnv,
} from "../src/config";

test("worker config prefers REDIS_TLS_URL, enables TLS for rediss://, and adds Heroku Postgres SSL", () => {
  const env = validateWorkerEnv({
    NODE_ENV: "production",
    DATABASE_URL: "postgres://u:p@ec2-db.amazonaws.com:5432/db",
    REDIS_URL: "redis://plain:6379",
    REDIS_TLS_URL: "rediss://:pass@ec2-redis.amazonaws.com:6380",
    ISSUANCE_MODE: "mock",
  });

  assert.equal(env.REDIS_URL, "rediss://:pass@ec2-redis.amazonaws.com:6380");
  assert.deepEqual(buildWorkerRedisOptions(env.REDIS_URL).tls, { rejectUnauthorized: false });
  assert.equal(buildWorkerRedisOptions("redis://127.0.0.1:6379").tls, undefined);
  assert.equal(
    normalizeWorkerDatabaseUrl(env.DATABASE_URL, true),
    "postgres://u:p@ec2-db.amazonaws.com:5432/db?sslmode=require&sslaccept=accept_invalid_certs",
  );
  assert.equal(normalizeWorkerDatabaseUrl(env.DATABASE_URL, false), env.DATABASE_URL);
});

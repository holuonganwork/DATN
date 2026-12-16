import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { validateEnv } from "./env.schema";
import { buildRedisConnectionOptions, normalizeHerokuDatabaseUrl } from "./heroku-env";

describe("env.schema & test DB guard", () => {
  const validProdDb = "postgresql://produser:example@db.internal:5432/certchain_prod";
  const validProdSigningKey = ["prod", "signing", "key", "minimum", "32", "bytes"].join("-");

  it("allows dev defaults when NODE_ENV is development or test", () => {
    const dev = validateEnv({ NODE_ENV: "development" });
    expect(dev.NODE_ENV).toBe("development");
    expect(dev.DATABASE_URL).toContain("certchain_dev");
    expect(dev.REDIS_URL).toBeUndefined();

    const withRedis = validateEnv({
      NODE_ENV: "development",
      REDIS_URL: "redis://127.0.0.1:6379",
      WORKER_HEALTH_URL: "",
    });
    expect(withRedis.REDIS_URL).toBe("redis://127.0.0.1:6379");
    expect(withRedis.WORKER_HEALTH_URL).toBeUndefined();

    const testEnv = validateEnv({ NODE_ENV: "test" });
    expect(testEnv.NODE_ENV).toBe("test");
  });

  it("rejects missing or dev-default DATABASE_URL and JWT_SIGNING_KEY when NODE_ENV=production", () => {
    expect(() =>
      validateEnv({
        NODE_ENV: "production",
        JWT_SIGNING_KEY: validProdSigningKey,
      }),
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      validateEnv({
        NODE_ENV: "production",
        DATABASE_URL: "postgresql://certuser:certdb@localhost:5433/certchain_dev?schema=public",
        JWT_SIGNING_KEY: validProdSigningKey,
      }),
    ).toThrow(/DATABASE_URL/);

    expect(() =>
      validateEnv({
        NODE_ENV: "production",
        DATABASE_URL: validProdDb,
      }),
    ).toThrow(/JWT_SIGNING_KEY/);

    expect(() =>
      validateEnv({
        NODE_ENV: "production",
        DATABASE_URL: validProdDb,
        JWT_SIGNING_KEY: ["dev", "jwt", "signing", "key", "local", "32b"].join("-"),
      }),
    ).toThrow(/JWT_SIGNING_KEY/);

    expect(() =>
      validateEnv({
        NODE_ENV: "production",
        DATABASE_URL: validProdDb,
        JWT_SIGNING_KEY: "short-prod-key-24-bytes!",
      }),
    ).toThrow(/JWT_SIGNING_KEY/);
  });

  it("accepts explicit non-default DATABASE_URL and >=32 char JWT_SIGNING_KEY in production", () => {
    const prod = validateEnv({
      NODE_ENV: "production",
      DATABASE_URL: validProdDb,
      JWT_SIGNING_KEY: validProdSigningKey,
    });
    expect(prod.NODE_ENV).toBe("production");
    expect(prod.DATABASE_URL).toBe(validProdDb);
  });

  it("requires an explicit s/m/h/d unit for JWT_EXPIRES_IN", () => {
    expect(() =>
      validateEnv({
        NODE_ENV: "development",
        JWT_EXPIRES_IN: "120",
      }),
    ).toThrow(/JWT_EXPIRES_IN/);

    expect(() =>
      validateEnv({
        NODE_ENV: "development",
        JWT_EXPIRES_IN: "0s",
      }),
    ).toThrow(/JWT_EXPIRES_IN/);

    const valid = validateEnv({
      NODE_ENV: "development",
      JWT_EXPIRES_IN: "120s",
    });
    expect(valid.JWT_EXPIRES_IN).toBe("120s");
  });

  it("enforces EVM_RPC_URL and non-zero ANCHOR_REGISTRY_ADDRESS when ISSUANCE_MODE=evm", () => {
    expect(() =>
      validateEnv({
        NODE_ENV: "development",
        ISSUANCE_MODE: "evm",
      }),
    ).toThrow(/EVM_RPC_URL/);

    expect(() =>
      validateEnv({
        NODE_ENV: "development",
        ISSUANCE_MODE: "evm",
        EVM_RPC_URL: "http://127.0.0.1:8545",
      }),
    ).toThrow(/ANCHOR_REGISTRY_ADDRESS/);

    const validEvm = validateEnv({
      NODE_ENV: "development",
      ISSUANCE_MODE: "evm",
      EVM_RPC_URL: "http://127.0.0.1:8545",
      ANCHOR_REGISTRY_ADDRESS: "0x5fbdb2315678afecb367f032d93f642f64180aa3",
    });
    expect(validEvm.ISSUANCE_MODE).toBe("evm");
    expect(validEvm.EVM_RPC_URL).toBe("http://127.0.0.1:8545");
  });

  it("enforces _test database name and local host in assert-test-db.mjs", () => {
    const guardUrl = pathToFileURL(
      path.resolve(__dirname, "../../scripts/assert-test-db.mjs"),
    ).href;

    const runGuard = (dbUrl: string, allowRemote = false): void => {
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import { assertSafeTestDatabaseUrl } from ${JSON.stringify(guardUrl)}; assertSafeTestDatabaseUrl(${JSON.stringify(dbUrl)}, ${allowRemote});`,
        ],
        { stdio: "pipe" },
      );
    };

    expect(() =>
      runGuard("postgresql://certuser:certdb@localhost:5433/certchain_test?schema=public"),
    ).not.toThrow();

    expect(() =>
      runGuard("postgresql://certuser:certdb@localhost:5433/certchain_dev?schema=public"),
    ).toThrow();

    expect(() =>
      runGuard("postgresql://certuser:certdb@prod-db.example.com:5432/certchain_test"),
    ).toThrow();

    expect(() =>
      runGuard("postgresql://certuser:certdb@prod-db.example.com:5432/certchain_test", true),
    ).not.toThrow();
  });

  it("parses ENABLE_SWAGGER, TRUST_PROXY, and AUTH_COOKIE_SAME_SITE safely", () => {
    const prod = validateEnv({
      NODE_ENV: "production",
      DATABASE_URL: validProdDb,
      JWT_SIGNING_KEY: validProdSigningKey,
      ENABLE_SWAGGER: "false",
      TRUST_PROXY: "1",
      AUTH_COOKIE_SAME_SITE: "none",
    });
    expect(prod.ENABLE_SWAGGER).toBe(false);
    expect(prod.TRUST_PROXY).toBe(1);
    expect(prod.AUTH_COOKIE_SAME_SITE).toBe("none");

    const devProxyBool = validateEnv({
      NODE_ENV: "development",
      TRUST_PROXY: "true",
      ENABLE_SWAGGER: "",
      AUTH_COOKIE_SAME_SITE: "strict",
    });
    expect(devProxyBool.TRUST_PROXY).toBe(true);
    expect(devProxyBool.ENABLE_SWAGGER).toBeUndefined();
    expect(devProxyBool.AUTH_COOKIE_SAME_SITE).toBe("strict");

    expect(() =>
      validateEnv({
        NODE_ENV: "development",
        AUTH_COOKIE_SAME_SITE: "none",
      }),
    ).toThrow(/AUTH_COOKIE_SAME_SITE/);

    expect(() =>
      validateEnv({
        NODE_ENV: "development",
        TRUST_PROXY: "invalid",
      }),
    ).toThrow(/TRUST_PROXY/);
  });

  it("supports Heroku REDIS_TLS_URL, rediss TLS options, WEB_DIST_DIR, and Postgres SSL normalization", () => {
    const herokuEnv = validateEnv({
      NODE_ENV: "production",
      DATABASE_URL: validProdDb,
      JWT_SIGNING_KEY: validProdSigningKey,
      REDIS_URL: "redis://plain-host:6379",
      REDIS_TLS_URL: "rediss://:pass@ec2-redis.example.com:6380",
      WEB_DIST_DIR: "/app/apps/web/dist",
    });
    expect(herokuEnv.REDIS_URL).toBe("rediss://:pass@ec2-redis.example.com:6380");
    expect(herokuEnv.WEB_DIST_DIR).toBe("/app/apps/web/dist");

    const tlsOpts = buildRedisConnectionOptions("rediss://:pass@ec2-redis.example.com:6380");
    expect(tlsOpts.tls).toEqual({ rejectUnauthorized: false });

    const plainOpts = buildRedisConnectionOptions("redis://127.0.0.1:6379");
    expect(plainOpts.tls).toBeUndefined();

    expect(normalizeHerokuDatabaseUrl("postgres://u:p@ec2-db.amazonaws.com:5432/db", true)).toBe(
      "postgres://u:p@ec2-db.amazonaws.com:5432/db?sslmode=require&sslaccept=accept_invalid_certs",
    );
    expect(normalizeHerokuDatabaseUrl("postgres://u:p@ec2-db.amazonaws.com:5432/db", false)).toBe(
      "postgres://u:p@ec2-db.amazonaws.com:5432/db",
    );
    expect(normalizeHerokuDatabaseUrl("postgresql://u:p@localhost:5432/db", true)).toBe(
      "postgresql://u:p@localhost:5432/db",
    );
  });
});

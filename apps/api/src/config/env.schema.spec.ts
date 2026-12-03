import { execFileSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { validateEnv } from "./env.schema";

describe("env.schema & test DB guard", () => {
  const validProdDb = "postgresql://produser:example@db.internal:5432/certchain_prod";
  const validProdSigningKey = ["prod", "signing", "key", "minimum", "32", "bytes"].join("-");

  it("allows dev defaults when NODE_ENV is development or test", () => {
    const dev = validateEnv({ NODE_ENV: "development" });
    expect(dev.NODE_ENV).toBe("development");
    expect(dev.DATABASE_URL).toContain("certchain_dev");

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
});

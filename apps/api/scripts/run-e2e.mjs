import { spawnSync } from "node:child_process";
import { assertSafeTestDatabaseUrl } from "./assert-test-db.mjs";

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ||
  "postgresql://certuser:certdb@localhost:5433/certchain_test?schema=public";

try {
  assertSafeTestDatabaseUrl(testDatabaseUrl, process.env.ALLOW_REMOTE_TEST_DB === "true");
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

const env = {
  ...process.env,
  NODE_ENV: "test",
  DATABASE_URL: testDatabaseUrl,
};

const run = (command) => {
  const result = spawnSync(command, {
    stdio: "inherit",
    shell: true,
    env,
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
};

run("npx prisma migrate deploy");
run("npx jest --config test/jest-e2e.config.cjs --runInBand");

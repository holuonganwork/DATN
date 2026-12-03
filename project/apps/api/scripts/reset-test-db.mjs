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

const result = spawnSync("npx prisma migrate reset --force --skip-seed", {
  stdio: "inherit",
  shell: true,
  env: {
    ...process.env,
    DATABASE_URL: testDatabaseUrl,
  },
});

process.exit(result.status ?? 1);

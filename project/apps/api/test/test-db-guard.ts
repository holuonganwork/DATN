const LOCAL_TEST_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export const assertSafeTestDatabaseUrl = (urlString: string | undefined): void => {
  if (!urlString || typeof urlString !== "string") {
    throw new Error("Missing DATABASE_URL for E2E tests.");
  }
  const parsed = new URL(urlString);
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error(`Unsupported E2E database protocol: ${parsed.protocol}`);
  }
  if (
    process.env.ALLOW_REMOTE_TEST_DB !== "true" &&
    !LOCAL_TEST_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    throw new Error(
      `Refusing to run destructive E2E tests against non-local host: ${parsed.hostname}`,
    );
  }
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test")) {
    throw new Error(
      `Refusing to truncate database "${dbName}" because its name does not end with "_test".`,
    );
  }
};

const LOCAL_TEST_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function assertSafeTestDatabaseUrl(urlString, allowRemote = false) {
  if (!urlString || typeof urlString !== "string") {
    throw new Error("Thiếu URL cơ sở dữ liệu test; từ chối chạy thao tác hủy dữ liệu.");
  }

  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new Error("TEST_DATABASE_URL không phải URL hợp lệ.");
  }

  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error(`TEST_DATABASE_URL phải dùng postgresql:// hoặc postgres:// (nhận: ${parsed.protocol}).`);
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!allowRemote && !LOCAL_TEST_HOSTS.has(hostname)) {
    throw new Error(
      `Từ chối chạy E2E/reset trên host không phải local (${hostname}). Đặt ALLOW_REMOTE_TEST_DB=true nếu cố ý.`,
    );
  }

  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName || !dbName.endsWith("_test")) {
    throw new Error(
      `Tên database test phải kết thúc bằng "_test" (nhận: "${dbName || "<empty>"}"). Từ chối chạy để bảo vệ dữ liệu.`,
    );
  }
}

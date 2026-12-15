import { expect, test, type Page } from "@playwright/test";

const WEB_URL = process.env.E2E_WEB_URL ?? "http://127.0.0.1:4174";
const API_URL = process.env.E2E_API_URL ?? "http://127.0.0.1:4101/v1";
const ANVIL_RPC_URL = process.env.E2E_ANVIL_RPC_URL ?? "http://127.0.0.1:18547";
const ADMIN_WALLET =
  process.env.E2E_ADMIN_WALLET ?? "0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266";
const ISSUER_WALLET =
  process.env.E2E_ISSUER_WALLET ?? "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const CREDENTIAL_SECRET = ["Web", "E2E", "2026"].join("@");

async function callAnvilRpc(method: string, params: unknown[] = []): Promise<unknown> {
  const response = await fetch(ANVIL_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const payload = (await response.json()) as { result?: unknown; error?: unknown };
  if (payload.error) {
    throw new Error(`Anvil RPC ${method} error: ${JSON.stringify(payload.error)}`);
  }
  return payload.result;
}

async function waitForAnvilReceipt(txHash: string): Promise<void> {
  for (let i = 0; i < 40; i += 1) {
    const receipt = await callAnvilRpc("eth_getTransactionReceipt", [txHash]);
    if (receipt) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for Anvil receipt ${txHash}`);
}

async function injectEip1193Wallet(page: Page, activeAccount: string, chainId = 31337) {
  await page.exposeFunction(
    "__e2eBridgeRpc",
    async (method: string, params: unknown[] = []): Promise<unknown> => {
      if (method === "eth_sendTransaction") {
        const txHash = (await callAnvilRpc("eth_sendTransaction", params)) as string;
        await waitForAnvilReceipt(txHash);
        return txHash;
      }
      return callAnvilRpc(method, params);
    },
  );

  await page.addInitScript(
    ({ account, initialChainId }) => {
      let currentChainId = initialChainId;
      let shouldReject = false;
      const listeners: Record<string, Array<(arg: unknown) => void>> = {
        accountsChanged: [],
        chainChanged: [],
      };

      const targetWindow = window as unknown as {
        __setWalletReject?: (flag: boolean) => void;
        __e2eBridgeRpc?: (method: string, params?: unknown[]) => Promise<unknown>;
        ethereum?: {
          request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
          on: (event: string, fn: (arg: unknown) => void) => void;
          removeListener: (event: string, fn: (arg: unknown) => void) => void;
        };
      };

      targetWindow.__setWalletReject = (flag: boolean) => {
        shouldReject = flag;
      };

      targetWindow.ethereum = {
        async request({ method, params }) {
          if (method === "eth_accounts" || method === "eth_requestAccounts") {
            return [account];
          }
          if (method === "eth_chainId") {
            return `0x${currentChainId.toString(16)}`;
          }
          if (method === "wallet_switchEthereumChain") {
            const first = Array.isArray(params) ? (params[0] as { chainId?: string }) : undefined;
            if (first?.chainId) {
              currentChainId = Number.parseInt(first.chainId, 16);
              for (const fn of listeners.chainChanged) {
                fn(first.chainId);
              }
            }
            return null;
          }
          if (method === "eth_sendTransaction") {
            if (shouldReject) {
              const err = new Error("User rejected the request.") as Error & { code: number };
              err.code = 4001;
              throw err;
            }
            const first = Array.isArray(params) ? (params[0] as Record<string, unknown>) : {};
            return targetWindow.__e2eBridgeRpc?.("eth_sendTransaction", [
              {
                ...first,
                gas: "0x1e8480",
              },
            ]);
          }
          return targetWindow.__e2eBridgeRpc?.(method, params ?? []);
        },
        on(event, fn) {
          if (!listeners[event]) listeners[event] = [];
          listeners[event].push(fn);
        },
        removeListener(event, fn) {
          if (!listeners[event]) return;
          listeners[event] = listeners[event].filter((item) => item !== fn);
        },
      };
    },
    { account: activeAccount, initialChainId: chainId },
  );
}

async function loginAs(page: Page, email: string) {
  await page.goto(`${WEB_URL}/login`);
  await page.getByPlaceholder("name@organization.edu.vn").fill(email);
  await page.getByPlaceholder("Nhập mật khẩu tối thiểu 6 ký tự...").fill(CREDENTIAL_SECRET);
  await page.getByRole("button", { name: "Đăng nhập →", exact: true }).click();
}

test.describe("CertChain End-to-End EVM & Audit Flows", () => {
  test("1. Admin authorizes Issuer wallet on-chain & logout error keeps session active (#6)", async ({
    page,
  }) => {
    await injectEip1193Wallet(page, ADMIN_WALLET);
    await loginAs(page, "admin@webe2e.edu.vn");

    await expect(page).toHaveURL(/\/console\/admin/);
    await expect(page.getByText("On-chain EVM").first()).toBeVisible();

    await page.getByPlaceholder("0x70997970...").fill(ISSUER_WALLET);
    await page.getByRole("button", { name: "Ủy quyền Ví cho Đơn vị" }).click();

    await expect(page.getByRole("button", { name: /1\. Ký registerIssuer on-chain/i })).toBeVisible();
    await page.getByRole("button", { name: /1\. Ký registerIssuer on-chain/i }).click();
    await expect(page.getByText(/Đã gửi giao dịch registerIssuer/i)).toBeVisible();

    await page.getByRole("button", { name: /2\. Ký authorizeIssuerWallet on-chain/i }).click();
    await expect(page.getByText(/Đã gửi giao dịch authorizeIssuerWallet/i)).toBeVisible();

    // Verify logout network failure does NOT falsely log the user out (#6)
    await page.route("**/auth/logout", (route) => route.abort());
    await page.locator(".app-sidebar").getByRole("button", { name: "Đăng xuất", exact: true }).click();

    await expect(page.locator(".logout-error-banner")).toBeVisible();
    await expect(page.getByText("Đã đăng xuất khỏi hệ thống.")).toHaveCount(0);
    await expect(page).toHaveURL(/\/console\/admin/);

    await page.unroute("**/auth/logout");
    await page.getByRole("button", { name: "Thử đăng xuất lại", exact: true }).click();
    await expect(page).toHaveURL(/\/login/);
  });

  test("2. Issuer CSV import errors, No-N+1 pagination (#5), reject/retry on-chain publish, verifier (#2/#3/#4), revoke (#7) & reissue (#12)", async ({
    page,
  }) => {
    await injectEip1193Wallet(page, ISSUER_WALLET);

    const batchDetailRequests: string[] = [];
    page.on("request", (req) => {
      if (/\/v1\/batches\/[^/]+$/.test(req.url()) && req.method() === "GET") {
        batchDetailRequests.push(req.url());
      }
    });

    await loginAs(page, "approver@webe2e.edu.vn");
    await expect(page).toHaveURL(/\/console\/overview/);
    // No N+1 fan-out when workspace loads (no batches selected initially)
    expect(batchDetailRequests.length).toBeLessThanOrEqual(1);

    // CSV import with row errors then valid import in Catalog + server-side pagination (#5)
    await page.locator(".app-sidebar").getByRole("button", { name: /Khóa học & Học viên/i }).click();
    await expect(page).toHaveURL(/\/console\/catalog/);

    const learnerTextarea = page.getByPlaceholder(/HV-2026-001,Tran Van B/i);
    await learnerTextarea.fill("subjectRef,displayName,cohort\nHV-BAD-01,,K67");
    await page.getByRole("button", { name: "Nhập danh sách Học viên CSV" }).click();
    await expect(page.locator(".csv-errors-wrap")).toBeVisible();

    await learnerTextarea.fill("subjectRef,displayName,cohort\nHV-E2E-001,Le Van C,K67-CNTT");
    await page.getByRole("button", { name: "Nhập danh sách Học viên CSV" }).click();
    await expect(page.getByText(/Đã nhập 1 hồ sơ học viên từ CSV thành công/i)).toBeVisible();
    await expect(page.getByLabel("Phân trang học viên")).toContainText("Tổng 1 học viên");

    // Batch creation, CSV entry import, Validate -> Approve -> Freeze
    await page.locator(".app-sidebar").getByRole("button", { name: /Lô phát hành/i }).click();
    await expect(page).toHaveURL(/\/console\/batches/);

    await page.getByPlaceholder("Nhập tên đợt phát hành...").fill("Đợt E2E On-chain 2026");
    await page.getByRole("button", { name: /\+ Tạo Lô Nháp/i }).click();
    await expect(page.getByRole("heading", { name: "Đợt E2E On-chain 2026" })).toBeVisible();

    const batchCsvTextarea = page.getByPlaceholder(/subjectRef,displayName,result,issuedAt/i);
    await batchCsvTextarea.fill(
      "subjectRef,displayName,result,issuedAt\nHV-E2E-001,Le Van C,Xuất sắc,2026-12-01T00:00:00Z",
    );
    await page.getByRole("button", { name: "Nhập hồ sơ CSV vào Lô" }).click();
    await expect(page.getByText(/Đã nhập 1 hồ sơ vào lô/i)).toBeVisible();

    await page.locator(".pipeline-action-bar").getByRole("button", { name: /Kiểm tra tính hợp lệ/i }).click();
    await expect(page.locator(".pipeline-action-bar").getByRole("button", { name: /Phê duyệt Lô/i })).toBeVisible();

    await page.locator(".pipeline-action-bar").getByRole("button", { name: /Phê duyệt Lô/i }).click();
    await expect(page.locator(".pipeline-action-bar").getByRole("button", { name: /Đóng băng/i })).toBeVisible();

    await page.locator(".pipeline-action-bar").getByRole("button", { name: /Đóng băng/i }).click();
    await expect(page.locator(".pipeline-action-bar").getByRole("button", { name: /Ký & Phát hành Lô On-chain/i })).toBeVisible();

    // User rejects wallet signature -> recovers cleanly -> retries & succeeds
    await page.evaluate(() => {
      (window as unknown as { __setWalletReject?: (f: boolean) => void }).__setWalletReject?.(true);
    });
    await page.locator(".pipeline-action-bar").getByRole("button", { name: /Ký & Phát hành Lô On-chain/i }).click();
    await expect(page.locator(".onchain-tx-banner").getByText(/từ chối ký/i).first()).toBeVisible();
    await expect(page.locator(".pipeline-action-bar").getByRole("button", { name: /Ký & Phát hành/i })).toBeVisible();

    await page.evaluate(() => {
      (window as unknown as { __setWalletReject?: (f: boolean) => void }).__setWalletReject?.(false);
    });
    await page.locator(".pipeline-action-bar").getByRole("button", { name: /Ký & Phát hành/i }).click();
    await expect(page.locator(".onchain-tx-banner").getByText("Đã xác nhận trên chuỗi")).toBeVisible();

    // Navigate to Credentials tab and verify issued credential in Public Verifier (#3)
    await page.locator(".app-sidebar").getByRole("button", { name: /Sổ Chứng chỉ/i }).click();
    await expect(page).toHaveURL(/\/console\/credentials/);

    const firstRow = page.locator("tbody tr").first();
    const credCode = (await firstRow.locator("code.code-strong").innerText()).trim();
    expect(credCode).toMatch(/^CERT-/);

    await firstRow.getByRole("button", { name: "Kiểm định" }).click();
    await expect(page).toHaveURL(new RegExp(`/verify/${credCode}`));
    await expect(page.getByText("HỢP LỆ (VALID)")).toBeVisible();
    await expect(page.getByText(/đã đối chiếu On-chain/i)).toBeVisible();

    // Switch to Inspector -> modifying JSON clears stale VALID badge (#2)
    await page.getByRole("button", { name: /2\. Payload & File Inspector/i }).click();
    const jsonEditor = page.getByLabel("Nội dung JSON Credential Package");
    await jsonEditor.fill('{"payload": {"credentialId": "edited"}');
    await expect(page.getByText("HỢP LỆ (VALID)")).toHaveCount(0);

    // Malformed nested object field never crashes React (#4)
    await jsonEditor.fill(
      JSON.stringify({
        payload: { holder: { unexpected: "object" } },
        anchor: { chainId: 31337 },
        proof: { leaf: "0x1", root: "0x2", path: [] },
      }),
    );
    await expect(page.locator(".inline-error")).toContainText("payload.");
    await expect(page.getByRole("heading", { name: /Payload & File Inspector/i })).toBeVisible();

    // Network failure clears stale report instead of holding old VALID (#2)
    await page.getByRole("button", { name: /1\. Tra cứu Mã \/ Tải File/i }).click();
    await page.route("**/public/credentials/**", (route) => route.abort());
    await page.getByLabel("Mã chứng chỉ", { exact: true }).fill(credCode);
    await page.getByRole("button", { name: "Xác thực ngay", exact: true }).click();
    await expect(page.getByText("KHÔNG THỂ KIỂM ĐỊNH (UNAVAILABLE)")).toBeVisible();
    await expect(page.getByText("HỢP LỆ (VALID)")).toHaveCount(0);
    await page.unroute("**/public/credentials/**");

    // Re-verify valid code so activePackage is cached cleanly, then test Holder Portal + PDF tamper detection
    await page.getByRole("button", { name: "Xác thực ngay", exact: true }).click();
    await expect(page.getByText("HỢP LỆ (VALID)")).toBeVisible();

    // Provision HOLDER user linked to HV-E2E-001 using stateless fetch() so neither page nor holderContext receives admin cookies
    const adminLoginRes = await fetch(`${API_URL}/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "admin@webe2e.edu.vn", password: CREDENTIAL_SECRET }),
    });
    expect(adminLoginRes.ok).toBe(true);
    const adminLoginJson = (await adminLoginRes.json()) as { data: { accessToken: string } };
    const adminApiToken = adminLoginJson.data.accessToken;

    const learnersRes = await fetch(`${API_URL}/learners?page=1&pageSize=20`, {
      headers: { Authorization: `Bearer ${adminApiToken}` },
    });
    expect(learnersRes.ok).toBe(true);
    const learnersJson = (await learnersRes.json()) as {
      data: Array<{ id: string; subjectRef: string }>;
    };
    const e2eLearner = learnersJson.data.find((l) => l.subjectRef === "HV-E2E-001");
    expect(e2eLearner).toBeDefined();

    const createHolderRes = await fetch(`${API_URL}/users`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${adminApiToken}`,
      },
      body: JSON.stringify({
        email: "holder@webe2e.edu.vn",
        password: CREDENTIAL_SECRET,
        displayName: "Le Van C",
        role: "HOLDER",
        organizationId: "org_web_e2e",
        learnerId: e2eLearner!.id,
      }),
    });
    expect(createHolderRes.ok).toBe(true);

    const holderContext = await page.context().browser()!.newContext();
    const holderPage = await holderContext.newPage();
    await loginAs(holderPage, "holder@webe2e.edu.vn");

    await expect(holderPage).toHaveURL(/\/console\/my-credentials/);
    await expect(holderPage.getByText(credCode, { exact: true })).toBeVisible();

    await holderPage.getByRole("button", { name: /Phôi & QR/i }).first().click();
    await expect(holderPage.getByAltText(`QR xác thực chứng chỉ ${credCode}`)).toBeVisible();
    await holderPage.locator(".modal-sheet").getByRole("button", { name: /Đóng/i }).click();

    const pdfDownloadRes = await holderPage.request.get(`${API_URL}/credentials/${credCode}/pdf`);
    expect(pdfDownloadRes.ok()).toBe(true);
    expect(pdfDownloadRes.headers()["content-type"]).toContain("application/pdf");
    const pdfBytes = await pdfDownloadRes.body();
    expect(pdfBytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    // Verify authentic PDF on Public Verifier -> VALID & pdf_sha256 PASS, then 1-byte tampered -> INVALID
    await holderPage.goto(`${WEB_URL}/verify/${credCode}`);
    await expect(holderPage.getByText("HỢP LỆ (VALID)")).toBeVisible();
    const pdfUploadInput = holderPage.locator('.upload-box input[type="file"]').nth(1);
    await pdfUploadInput.setInputFiles({
      name: `${credCode}.pdf`,
      mimeType: "application/pdf",
      buffer: pdfBytes,
    });
    await expect(holderPage.getByText("HỢP LỆ (VALID)")).toBeVisible();
    await expect(holderPage.getByText(/SHA-256 tệp PDF khớp hoàn toàn/i)).toBeVisible();

    const tamperedBytes = Buffer.from(pdfBytes);
    tamperedBytes[Math.floor(tamperedBytes.length / 2)] ^= 0xff;
    await pdfUploadInput.setInputFiles({
      name: `${credCode}-tampered.pdf`,
      mimeType: "application/pdf",
      buffer: tamperedBytes,
    });
    await expect(holderPage.getByText("SAI BẰNG CHỨNG (INVALID)")).toBeVisible();
    await holderContext.close();

    // Navigate via SPA button so in-memory activePackage remains active for #7 refresh check
    await page.getByRole("button", { name: "Vào Bảng điều khiển →" }).click();
    await page.locator(".app-sidebar").getByRole("button", { name: /Sổ Chứng chỉ/i }).click();
    await expect(page).toHaveURL(/\/console\/credentials/);
    const credRow = page.locator("tbody tr", { hasText: credCode });
    await credRow.getByRole("button", { name: "Thu hồi" }).click();
    await page.getByPlaceholder("Nhập lý do thu hồi chứng chỉ...").fill("Thu hồi kiểm thử E2E");
    await page.getByRole("button", { name: "Ký & Xác nhận Thu hồi On-chain" }).click();

    await expect(credRow.locator(".status-pill")).toHaveText("Đã thu hồi");
    // Reissue MUST be visible on REVOKED credential (#12), while Revoke is hidden
    await expect(credRow.getByRole("button", { name: "Cấp lại" })).toBeVisible();
    await expect(credRow.getByRole("button", { name: "Thu hồi" })).toHaveCount(0);

    // Reissue from REVOKED credential (#12)
    await credRow.getByRole("button", { name: "Cấp lại" }).click();
    await page.getByPlaceholder("Nhập lý do cấp lại...").fill("Cấp lại bản thay thế sau thu hồi");
    await page.getByRole("button", { name: "Phát hành Chứng chỉ Cấp lại" }).click();
    await expect(page.getByText(/Đã cấp lại chứng chỉ mới/i)).toBeVisible();

    // Old credential verification shows REVOKED (#7)
    await page.goto(`${WEB_URL}/verify/${credCode}`);
    await expect(page.getByText("ĐÃ THU HỒI (REVOKED)")).toBeVisible();
  });
});

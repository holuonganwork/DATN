import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");
const API_ROOT = path.join(PROJECT_ROOT, "apps/api");
const WORKER_ROOT = path.join(PROJECT_ROOT, "workers/chain-worker");
const CONTRACTS_ROOT = path.join(PROJECT_ROOT, "contracts");
const CLI_ENTRY = path.join(PROJECT_ROOT, "apps/verifier-cli/dist/cli.js");

const requireFromApi = createRequire(path.join(API_ROOT, "package.json"));
const { PrismaClient, Role, UserStatus } = requireFromApi("@prisma/client");
const bcrypt = requireFromApi("bcryptjs");
const { computePdfSha256 } = requireFromApi("@certchain/credential-core");
const {
  encodeAuthorizeIssuerWalletCalldata,
  encodeDeployRegistryData,
  encodeRegisterIssuerCalldata,
  encodeRevokeCredentialCalldata,
} = requireFromApi("@certchain/blockchain");

const ANVIL_HOST = "127.0.0.1";
const ANVIL_PORT = 18560;
const ANVIL_RPC_URL = `http://${ANVIL_HOST}:${ANVIL_PORT}`;
const API_PORT = 4102;
const API_BASE_URL = `http://127.0.0.1:${API_PORT}/v1`;
const WORKER_PORT = 3102;
const CHAIN_ID = 31337;
const DB_URL =
  process.env.TEST_DATABASE_URL ||
  "postgresql://certuser:certdb@localhost:5433/certchain_test?schema=public";
const REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";
const DEMO_CREDENTIAL = ["Demo", "Step", "2026"].join("@");

function assertSafeTestDb(url) {
  const parsed = new URL(url);
  const dbName = parsed.pathname.replace(/^\/+/, "");
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to run demo script against non-test database "${dbName}"`);
  }
}

function resolveAnvilBinary() {
  const winDefault = path.join(os.homedir(), ".foundry", "bin", "anvil.exe");
  if (process.platform === "win32" && fs.existsSync(winDefault)) {
    return winDefault;
  }
  const unixDefault = path.join(os.homedir(), ".foundry", "bin", "anvil");
  if (fs.existsSync(unixDefault)) {
    return unixDefault;
  }
  return "anvil";
}

function startAnvil() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      resolveAnvilBinary(),
      ["--host", ANVIL_HOST, "--port", String(ANVIL_PORT), "--chain-id", String(CHAIN_ID), "--silent"],
      { cwd: CONTRACTS_ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error("Timed out waiting for Anvil"));
      }
    }, 15000);

    const poll = async () => {
      for (let i = 0; i < 40 && !settled; i++) {
        try {
          const res = await fetch(ANVIL_RPC_URL, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
          });
          if (res.ok) {
            settled = true;
            clearTimeout(timer);
            resolve(child);
            return;
          }
        } catch {
          // waiting
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    };
    void poll();
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
  });
}

function stopChild(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === "win32" && child.pid) {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    process.stderr.write("Warning: child cleanup failed.\n");
  }
}

async function rpc(method, params = []) {
  const res = await fetch(ANVIL_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(`RPC ${method} failed: ${JSON.stringify(json.error)}`);
  }
  return json.result;
}

async function sendTx(from, to, data) {
  const txHash = await rpc("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: "0x3d0900" }]);
  for (let i = 0; i < 50; i++) {
    const receipt = await rpc("eth_getTransactionReceipt", [txHash]);
    if (receipt) {
      if (receipt.status !== "0x1") {
        throw new Error(`Tx ${txHash} reverted`);
      }
      return receipt;
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(`Timed out waiting for tx ${txHash}`);
}

async function waitForHttp(url, pred, label) {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(url);
      if (res.ok && (!pred || (await pred(res)))) return;
    } catch {
      // booting
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

async function apiJson(pathname, { method = "GET", token, body, contentType, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (token) reqHeaders.Authorization = `Bearer ${token}`;
  let payloadBody;
  if (body !== undefined) {
    if (contentType === "text/csv") {
      reqHeaders["Content-Type"] = "text/csv";
      payloadBody = body;
    } else {
      reqHeaders["Content-Type"] = "application/json";
      payloadBody = JSON.stringify(body);
    }
  }
  const res = await fetch(`${API_BASE_URL}${pathname}`, { method, headers: reqHeaders, body: payloadBody });
  const text = await res.text();
  const parsed = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(`API ${method} ${pathname} failed (${res.status}): ${text}`);
  }
  return parsed.data;
}

async function truncateAll(prisma) {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "audit_logs", "idempotency_records", "chain_events", "blockchain_transactions", "issuer_wallets", "credentials", "batch_entries", "batches", "learners", "courses", "users", "organizations", "indexer_checkpoints" CASCADE',
  );
}

function startWorkerProcess(registryAddress, storageKeyEnv = {}) {
  const child = spawn(process.execPath, [path.join(WORKER_ROOT, "dist/src/main.js")], {
    cwd: WORKER_ROOT,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: {
      ...process.env,
      NODE_ENV: "test",
      DATABASE_URL: DB_URL,
      REDIS_URL,
      ISSUANCE_MODE: "evm",
      ANCHOR_CHAIN_ID: String(CHAIN_ID),
      ANCHOR_REGISTRY_ADDRESS: registryAddress,
      EVM_RPC_URL: ANVIL_RPC_URL,
      WORKER_HEALTH_PORT: String(WORKER_PORT),
      INDEXER_POLL_INTERVAL_MS: "300",
      ...storageKeyEnv,
    },
  });
  return child;
}

function runVerifierCli(args) {
  const res = spawnSync(process.execPath, [CLI_ENTRY, ...args, "--json"], {
    encoding: "utf8",
    windowsHide: true,
  });
  return {
    exitCode: res.status ?? -1,
    parsed: res.stdout ? JSON.parse(res.stdout) : null,
  };
}

async function main() {
  assertSafeTestDb(DB_URL);
  const apiMain = path.join(API_ROOT, "dist/src/main.js");
  const workerMain = path.join(WORKER_ROOT, "dist/src/main.js");
  if (!fs.existsSync(apiMain) || !fs.existsSync(workerMain) || !fs.existsSync(CLI_ENTRY)) {
    throw new Error("Compiled API, Chain Worker, or Verifier CLI missing. Build workspaces first.");
  }

  const artifactPath = path.join(CONTRACTS_ROOT, "out/CertChainRegistry.sol/CertChainRegistry.json");
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  const bytecode = artifact.bytecode?.object ?? artifact.bytecode;

  let anvilChild = null;
  let apiChild = null;
  let workerChild = null;
  let prisma = null;
  const tempWorkDir = fs.mkdtempSync(path.join(os.tmpdir(), "certchain-demo13-"));
  const storageDir = path.join(tempWorkDir, "storage");
  fs.mkdirSync(storageDir, { recursive: true });

  const stepResults = [];
  const recordStep = (step, title, details) => {
    stepResults.push({ step, title, passed: true, details });
    process.stdout.write(`[demo-13] Step ${String(step).padStart(2, "0")}/13 PASS: ${title}\n`);
  };

  try {
    anvilChild = await startAnvil();
    const accounts = await rpc("eth_accounts");
    const adminWallet = accounts[0];
    const issuerWallet = accounts[1];

    const deployRec = await sendTx(adminWallet, null, encodeDeployRegistryData(bytecode, adminWallet));
    const registryAddress = String(deployRec.contractAddress).toLowerCase();

    prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
    await prisma.$connect();
    await truncateAll(prisma);

    const passHash = await bcrypt.hash(DEMO_CREDENTIAL, 6);
    await prisma.user.create({
      data: {
        id: "usr_demo_sysadmin",
        email: "sysadmin@demo.local",
        passwordHash: passHash,
        displayName: "Demo System Admin",
        role: Role.SYSTEM_ADMIN,
        status: UserStatus.ACTIVE,
        organizationId: null,
      },
    });

    const signingKey = ["certchain", "demo13", "ephemeral", "runtime", "hmac", "2026"].join("-");
    apiChild = spawn(process.execPath, [apiMain], {
      cwd: API_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...process.env,
        NODE_ENV: "test",
        PORT: String(API_PORT),
        DATABASE_URL: DB_URL,
        REDIS_URL,
        WORKER_HEALTH_URL: `http://127.0.0.1:${WORKER_PORT}/health`,
        JWT_SIGNING_KEY: signingKey,
        JWT_EXPIRES_IN: "8h",
        WEB_ORIGIN: "http://localhost:5173",
        ISSUANCE_MODE: "evm",
        ANCHOR_CHAIN_ID: String(CHAIN_ID),
        ANCHOR_REGISTRY_ADDRESS: registryAddress,
        EVM_RPC_URL: ANVIL_RPC_URL,
        STORAGE_DRIVER: "local",
        STORAGE_LOCAL_DIR: storageDir,
        PUBLIC_VERIFY_BASE_URL: "http://localhost:5173",
      },
    });
    await waitForHttp(`${API_BASE_URL}/health`, async (r) => (await r.json())?.data?.mode === "EVM", "Backend API");

    workerChild = startWorkerProcess(registryAddress);
    await waitForHttp(`http://127.0.0.1:${WORKER_PORT}/health`, null, "Chain Worker");

    const { accessToken: adminToken } = await apiJson("/auth/login", {
      method: "POST",
      body: { email: "sysadmin@demo.local", password: DEMO_CREDENTIAL },
    });

    // Step 1: Register Issuer A & authorize wallet off-chain + on-chain
    const org = await apiJson("/issuers", {
      method: "POST",
      token: adminToken,
      body: {
        code: "HUST-DEMO",
        legalName: "Đại học Bách khoa Hà Nội (Demo)",
        displayName: "ĐH Bách Khoa Hà Nội",
        verificationRef: "QD-DEMO-13",
      },
    });
    await apiJson(`/issuers/${org.id}/status`, {
      method: "PATCH",
      token: adminToken,
      body: { status: "ACTIVE" },
    });
    const walletAuth = await apiJson(`/issuers/${org.id}/wallets`, {
      method: "POST",
      token: adminToken,
      body: { chainId: CHAIN_ID, address: issuerWallet },
    });
    assert.equal(walletAuth.wallet.status, "AUTHORIZED");
    await sendTx(adminWallet, registryAddress, encodeRegisterIssuerCalldata(org.id, org.displayName));
    await sendTx(adminWallet, registryAddress, encodeAuthorizeIssuerWalletCalldata(org.id, issuerWallet));

    await apiJson("/users", {
      method: "POST",
      token: adminToken,
      body: {
        email: "op@hust.demo.local",
        password: DEMO_CREDENTIAL,
        displayName: "Demo Operator",
        role: "ISSUER_OPERATOR",
        organizationId: org.id,
      },
    });
    await apiJson("/users", {
      method: "POST",
      token: adminToken,
      body: {
        email: "appr@hust.demo.local",
        password: DEMO_CREDENTIAL,
        displayName: "Demo Approver",
        role: "ISSUER_APPROVER",
        organizationId: org.id,
      },
    });
    const { accessToken: opToken } = await apiJson("/auth/login", {
      method: "POST",
      body: { email: "op@hust.demo.local", password: DEMO_CREDENTIAL },
    });
    const { accessToken: apprToken } = await apiJson("/auth/login", {
      method: "POST",
      body: { email: "appr@hust.demo.local", password: DEMO_CREDENTIAL },
    });
    recordStep(1, "Đăng ký đơn vị A và ủy quyền ví EVM on-chain", { orgId: org.id, issuerWallet });

    // Step 2: Create course
    const course = await apiJson("/courses", {
      method: "POST",
      token: opToken,
      body: {
        code: "BC-DEMO-101",
        name: "Kỹ thuật Blockchain & Hợp đồng thông minh",
        version: "2026.1",
        durationHours: 60,
        gradingRule: "SCALE_10",
      },
    });
    recordStep(2, "Tạo khóa học đào tạo", { courseId: course.id, courseCode: course.code });

    // Step 3: Import 1,000 learners CSV into batch
    const batch = await apiJson("/batches", {
      method: "POST",
      token: opToken,
      body: { courseId: course.id, title: "Đợt tốt nghiệp 1.000 học viên K2026" },
    });
    const csvLines = ["subjectRef,displayName,result,issuedAt"];
    for (let i = 1; i <= 1000; i++) {
      csvLines.push(`HV-D13-${String(i).padStart(4, "0")},Nguyễn Học Viên ${i},Xuất sắc (9.3/10),2026-12-01T00:00:00Z`);
    }
    const imported = await apiJson(`/batches/${batch.id}/entries/import`, {
      method: "POST",
      token: opToken,
      contentType: "text/csv",
      body: csvLines.join("\n"),
    });
    assert.equal(imported.importedCount, 1000);
    recordStep(3, "Nhập lô 1.000 học viên từ CSV", { batchId: batch.id, importedCount: imported.importedCount });

    // Step 4: Validate (auto-renders 1,000 real Vietnamese PDFs) -> Approve -> Freeze
    const valStart = performance.now();
    const validated = await apiJson(`/batches/${batch.id}/validate`, { method: "POST", token: opToken });
    const validateMs = Math.round(performance.now() - valStart);
    assert.equal(validated.entryCount, 1000);
    assert.equal(validated.status, "VALIDATED");

    await apiJson(`/batches/${batch.id}/approve`, { method: "POST", token: apprToken });
    const frozen = await apiJson(`/batches/${batch.id}/freeze`, { method: "POST", token: apprToken });
    assert.equal(frozen.status, "FROZEN");
    recordStep(4, "Kiểm tra, sinh 1.000 PDF/pdfSha256, duyệt và freeze batch", {
      validateMs,
      merkleRoot: frozen.merkleRoot,
    });

    // Step 5: Issuer signs publishBatch on-chain & submits txHash
    const intent = await apiJson(`/batches/${batch.id}/publish-intent`, {
      method: "POST",
      token: apprToken,
      headers: { "Idempotency-Key": "demo13-publish-1" },
    });
    const pubReceipt = await sendTx(issuerWallet, registryAddress, intent.calldata);
    recordStep(5, "Issuer ký publishBatch trên EVM", { txHash: pubReceipt.transactionHash });

    // Step 6: Confirm receipt/event & batch CONFIRMED
    const subResult = await apiJson("/chain-submissions", {
      method: "POST",
      token: apprToken,
      body: {
        transactionId: intent.transactionId,
        batchId: batch.id,
        txHash: pubReceipt.transactionHash,
        chainId: CHAIN_ID,
        registryAddress,
      },
    });
    assert.equal(subResult.status, "CONFIRMED");
    const confirmedBatch = await apiJson(`/batches/${batch.id}`, { token: opToken });
    assert.equal(confirmedBatch.status, "CONFIRMED");
    recordStep(6, "Xác nhận receipt & sự kiện BatchPublished", {
      txStatus: subResult.status,
      batchStatus: confirmedBatch.status,
    });

    // Step 7: Create Holder user for learner #1 & download JSON + PDF
    const batchEntries = confirmedBatch.entries;
    assert.equal(batchEntries.length, 1000);
    const firstEntry = batchEntries[0];
    const secondEntry = batchEntries[1];
    const thirdEntry = batchEntries[2];

    await apiJson("/users", {
      method: "POST",
      token: adminToken,
      body: {
        email: "holder1@demo.local",
        password: DEMO_CREDENTIAL,
        displayName: firstEntry.holderName,
        role: "HOLDER",
        organizationId: org.id,
        learnerId: firstEntry.learnerId,
      },
    });
    const { accessToken: holderToken } = await apiJson("/auth/login", {
      method: "POST",
      body: { email: "holder1@demo.local", password: DEMO_CREDENTIAL },
    });
    const holderCreds = await apiJson("/holder/credentials", { token: holderToken });
    assert.equal(holderCreds.length, 1);
    const cred1 = holderCreds[0];
    const cred1Pkg = await apiJson(`/credentials/${cred1.id}/package`, { token: holderToken });

    const pdfFetchRes = await fetch(`${API_BASE_URL}/credentials/${cred1.id}/pdf`, {
      headers: { Authorization: `Bearer ${holderToken}` },
    });
    assert.equal(pdfFetchRes.ok, true);
    assert.equal(pdfFetchRes.headers.get("cache-control"), "private, no-store");
    const cred1PdfBytes = Buffer.from(await pdfFetchRes.arrayBuffer());
    assert.equal(cred1PdfBytes.subarray(0, 5).toString("ascii"), "%PDF-");
    const cred1PdfSha = computePdfSha256(cred1PdfBytes);
    assert.equal(cred1PdfSha, cred1Pkg.payload.pdfSha256);

    const cred2Pkg = await apiJson(`/credentials/${secondEntry.credentialId}/package`, { token: opToken });
    const cred3Pkg = await apiJson(`/credentials/${thirdEntry.credentialId}/package`, { token: opToken });
    recordStep(7, "Học viên đăng nhập Holder Portal nhận JSON và PDF chính thức", {
      credentialCode: cred1.code,
      pdfBytes: cred1PdfBytes.length,
    });

    // Step 8: Verifier checks authentic JSON + PDF -> VALID
    const verifyValid = await apiJson("/verifications", {
      method: "POST",
      body: { package: cred1Pkg, pdfSha256: cred1PdfSha },
    });
    assert.equal(verifyValid.result, "VALID");
    const pdfCheckPass = verifyValid.checks.find((c) => c.key === "pdf_sha256")?.status;
    assert.equal(pdfCheckPass, "PASS");
    recordStep(8, "Xác minh thành công gói JSON và PDF gốc (VALID / PASS)", { result: verifyValid.result });

    // Step 9: Tamper JSON holder name AND tamper 1 byte of PDF -> both detected INVALID
    const tamperedPkg = structuredClone(cred1Pkg);
    tamperedPkg.payload.holder = "Kẻ Giả Mạo";
    const verifyTamperedJson = await apiJson("/verifications", {
      method: "POST",
      body: { package: tamperedPkg, pdfSha256: cred1PdfSha },
    });
    assert.equal(verifyTamperedJson.result, "INVALID");

    const tamperedPdfBytes = Buffer.from(cred1PdfBytes);
    tamperedPdfBytes[Math.floor(tamperedPdfBytes.length / 2)] ^= 0xff;
    const verifyTamperedPdf = await apiJson("/verifications", {
      method: "POST",
      body: { package: cred1Pkg, pdfSha256: computePdfSha256(tamperedPdfBytes) },
    });
    assert.equal(verifyTamperedPdf.result, "INVALID");
    recordStep(9, "Phát hiện giả mạo tên trong JSON và sửa 1 byte tệp PDF (INVALID)", {
      jsonTamperResult: verifyTamperedJson.result,
      pdfTamperResult: verifyTamperedPdf.result,
    });

    // Step 10: Revoke credential #1 on-chain
    const revIntent = await apiJson(`/credentials/${cred1.id}/revoke-intent`, {
      method: "POST",
      token: apprToken,
      headers: { "Idempotency-Key": "demo13-revoke-1" },
      body: { reason: "Thu hồi kiểm thử demo 13 bước" },
    });
    const revRec = await sendTx(issuerWallet, registryAddress, revIntent.calldata);
    await apiJson("/chain-submissions", {
      method: "POST",
      token: apprToken,
      body: {
        transactionId: revIntent.transactionId,
        credentialId: cred1.id,
        txHash: revRec.transactionHash,
        chainId: CHAIN_ID,
        registryAddress,
      },
    });
    recordStep(10, "Thu hồi chứng chỉ #1 trên Smart Contract", { revokeTx: revRec.transactionHash });

    // Step 11: Verify cred1 -> REVOKED and sibling cred2 -> VALID
    const checkRevoked = await apiJson(`/public/credentials/${cred1.code}`);
    assert.equal(checkRevoked.verification.result, "REVOKED");
    const checkSibling = await apiJson("/verifications", { method: "POST", body: { package: cred2Pkg } });
    assert.equal(checkSibling.result, "VALID");
    recordStep(11, "Kiểm chứng cred #1 REVOKED và cred #2 cùng lô vẫn VALID", {
      cred1Result: checkRevoked.verification.result,
      cred2Result: checkSibling.result,
    });

    // Probe /v1/metrics before shutting down API
    const apiMetricsRes = await fetch(`${API_BASE_URL}/metrics`);
    assert.equal(apiMetricsRes.ok, true);
    const apiMetricsText = await apiMetricsRes.text();
    assert.match(apiMetricsText, /certchain_verifications_total/);

    // Step 12: Kill Backend API, keep Anvil RPC, verify independently via CLI
    stopChild(apiChild);
    apiChild = null;
    await new Promise((r) => setTimeout(r, 400));

    const cred1PkgPath = path.join(tempWorkDir, "cred1.json");
    const cred2PkgPath = path.join(tempWorkDir, "cred2.json");
    const cred1PdfPath = path.join(tempWorkDir, "cred1.pdf");
    const cred1TamperedPdfPath = path.join(tempWorkDir, "cred1-tampered.pdf");
    fs.writeFileSync(cred1PkgPath, JSON.stringify(cred1Pkg, null, 2), "utf8");
    fs.writeFileSync(cred2PkgPath, JSON.stringify(cred2Pkg, null, 2), "utf8");
    fs.writeFileSync(cred1PdfPath, cred1PdfBytes);
    fs.writeFileSync(cred1TamperedPdfPath, tamperedPdfBytes);

    const cliValid = runVerifierCli([
      "--package",
      cred2PkgPath,
      "--rpc",
      ANVIL_RPC_URL,
      "--chain-id",
      String(CHAIN_ID),
      "--registry",
      registryAddress,
    ]);
    assert.equal(cliValid.exitCode, 0);
    assert.equal(cliValid.parsed.status, "VALID");

    const cliRevoked = runVerifierCli([
      "--package",
      cred1PkgPath,
      "--rpc",
      ANVIL_RPC_URL,
      "--chain-id",
      String(CHAIN_ID),
      "--registry",
      registryAddress,
    ]);
    assert.equal(cliRevoked.exitCode, 1);
    assert.equal(cliRevoked.parsed.status, "REVOKED");

    const cliTampered = runVerifierCli([
      "--package",
      cred1PkgPath,
      "--pdf",
      cred1TamperedPdfPath,
      "--rpc",
      ANVIL_RPC_URL,
      "--chain-id",
      String(CHAIN_ID),
      "--registry",
      registryAddress,
    ]);
    assert.equal(cliTampered.exitCode, 1);
    assert.equal(cliTampered.parsed.status, "INVALID");
    recordStep(12, "Tắt Backend API, xác minh độc lập trực tiếp qua RPC bằng Verifier CLI", {
      cliValidExit: cliValid.exitCode,
      cliRevokedExit: cliRevoked.exitCode,
      cliTamperedExit: cliTampered.exitCode,
    });

    // Step 13: Stop worker, trigger direct on-chain revoke for cred3, restart worker twice -> backfill & 0 duplicates
    stopChild(workerChild);
    workerChild = null;
    await new Promise((r) => setTimeout(r, 300));

    const directRevokeRec = await sendTx(
      issuerWallet,
      registryAddress,
      encodeRevokeCredentialCalldata(batch.id, cred3Pkg.proof.leaf, cred3Pkg.proof.path),
    );
    workerChild = startWorkerProcess(registryAddress);
    await waitForHttp(`http://127.0.0.1:${WORKER_PORT}/health`, null, "Chain Worker restart 1");

    let cred3Status = null;
    for (let i = 0; i < 40; i++) {
      const updated = await prisma.credential.findUnique({ where: { id: thirdEntry.credentialId } });
      if (updated?.status === "REVOKED") {
        cred3Status = updated.status;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(cred3Status, "REVOKED");
    const countAfterRestart1 = await prisma.chainEvent.count();

    // Restart worker a 2nd time over already indexed blocks -> verify 0 duplicate events
    stopChild(workerChild);
    workerChild = null;
    await new Promise((r) => setTimeout(r, 300));
    workerChild = startWorkerProcess(registryAddress);
    await waitForHttp(`http://127.0.0.1:${WORKER_PORT}/health`, null, "Chain Worker restart 2");
    await new Promise((r) => setTimeout(r, 800));
    const countAfterRestart2 = await prisma.chainEvent.count();
    assert.equal(countAfterRestart2, countAfterRestart1);

    recordStep(13, "Khởi động lại Worker đọc bù sự kiện và chống trùng", {
      directRevokeTx: directRevokeRec.transactionHash,
      cred3DbStatusAfterBackfill: cred3Status,
      chainEventsAfterRestart1: countAfterRestart1,
      chainEventsAfterRestart2: countAfterRestart2,
      duplicateEventsCreated: countAfterRestart2 - countAfterRestart1,
    });

    const reportOut = path.join(PROJECT_ROOT, "benchmarks/results/demo-13-steps-report.json");
    fs.mkdirSync(path.dirname(reportOut), { recursive: true });
    fs.writeFileSync(
      reportOut,
      `${JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          registryAddress,
          chainId: CHAIN_ID,
          batchEntryCount: 1000,
          validateAndPdfDurationMs: validateMs,
          all13StepsPassed: stepResults.length === 13 && stepResults.every((s) => s.passed),
          steps: stepResults,
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    process.stdout.write(`[demo-13] All 13/13 steps passed! Saved ${reportOut}\n`);
  } finally {
    stopChild(workerChild);
    stopChild(apiChild);
    if (prisma) {
      try {
        await truncateAll(prisma);
        await prisma.$disconnect();
      } catch {
        // ignore cleanup error
      }
    }
    stopChild(anvilChild);
    fs.rmSync(tempWorkDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
});

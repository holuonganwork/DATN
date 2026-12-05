import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  buildMerkleTree,
  computePayloadDigest,
  computePdfSha256,
  normalizeAnchor,
  normalizePayload,
} from "@certchain/credential-core";
import {
  encodeAuthorizeIssuerWalletCalldata,
  encodeDeployRegistryData,
  encodePublishBatchCalldata,
  encodeRegisterIssuerCalldata,
  encodeRevokeCredentialCalldata,
} from "@certchain/blockchain";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = path.resolve(SCRIPT_DIR, "..");
const PROJECT_ROOT = path.resolve(CLI_ROOT, "..", "..");
const CONTRACTS_ROOT = path.join(PROJECT_ROOT, "contracts");
const VERIFIER_WEB_ROOT = path.join(PROJECT_ROOT, "apps", "verifier-web");
const WEB_ROOT = path.join(PROJECT_ROOT, "apps", "web");

const requireFromWeb = createRequire(path.join(WEB_ROOT, "package.json"));

const ANVIL_HOST = "127.0.0.1";
const ANVIL_PORT = 18548;
const CHAIN_ID = 31337;
const RPC_URL = `http://${ANVIL_HOST}:${ANVIL_PORT}`;

const VERIFIER_WEB_HOST = "127.0.0.1";
const VERIFIER_WEB_PORT = 4175;
const VERIFIER_WEB_URL = `http://${VERIFIER_WEB_HOST}:${VERIFIER_WEB_PORT}`;

function resolveFoundryBinary(binaryName) {
  const exeName = process.platform === "win32" ? `${binaryName}.exe` : binaryName;
  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const candidates = [
    ...pathDirs.map((dir) => path.join(dir, exeName)),
    path.join(os.homedir(), ".foundry", "bin", exeName),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return binaryName;
}

function stopChild(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === "win32" && child.pid) {
      spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    process.stderr.write("Warning: unable to stop child process.\n");
  }
}

function startAnvil() {
  const anvilPath = resolveFoundryBinary("anvil");
  return new Promise((resolve, reject) => {
    const child = spawn(
      anvilPath,
      ["--host", ANVIL_HOST, "--port", String(ANVIL_PORT), "--chain-id", String(CHAIN_ID)],
      { cwd: CONTRACTS_ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );

    let output = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        stopChild(child);
        reject(new Error(`Timed out waiting for Anvil at ${RPC_URL}.\n${output}`));
      }
    }, 20000);

    const onChunk = (chunk) => {
      output += chunk.toString("utf8");
      if (!settled && output.includes(`Listening on ${ANVIL_HOST}:${ANVIL_PORT}`)) {
        settled = true;
        clearTimeout(timer);
        resolve(child);
      }
    };

    child.stdout.on("data", onChunk);
    child.stderr.on("data", onChunk);
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.on("exit", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Anvil exited prematurely (${code}).\n${output}`));
      }
    });
  });
}

async function rpcCall(method, params = []) {
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const payload = await response.json();
  if (payload.error) {
    throw new Error(`RPC ${method} error: ${JSON.stringify(payload.error)}`);
  }
  return payload.result;
}

async function waitForReceipt(txHash) {
  for (let i = 0; i < 40; i += 1) {
    const receipt = await rpcCall("eth_getTransactionReceipt", [txHash]);
    if (receipt) {
      if (receipt.status !== "0x1") {
        throw new Error(`Transaction ${txHash} reverted on Anvil`);
      }
      return receipt;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for receipt ${txHash}`);
}

async function sendTx({ from, to, data }) {
  const txHash = await rpcCall("eth_sendTransaction", [
    { from, ...(to ? { to } : {}), data, gas: "0x3d0900" },
  ]);
  const receipt = await waitForReceipt(txHash);
  return { txHash, receipt };
}

function runCompiledCli(args) {
  const cliEntry = path.join(CLI_ROOT, "dist", "cli.js");
  return spawnSync(process.execPath, [cliEntry, ...args], {
    cwd: CLI_ROOT,
    encoding: "utf8",
    windowsHide: true,
  });
}

async function waitForHttpReady(url) {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Waiting for dev server
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  const artifactPath = path.join(
    CONTRACTS_ROOT,
    "out",
    "CertChainRegistry.sol",
    "CertChainRegistry.json",
  );
  const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
  const bytecode = artifact.bytecode?.object || artifact.bytecode;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "certchain-indep-e2e-"));
  let anvilChild = null;
  let viteChild = null;

  try {
    process.stdout.write("[indep-e2e] Starting Anvil (NO Backend API / NO DB)...\n");
    anvilChild = await startAnvil();
    const accounts = await rpcCall("eth_accounts");
    assert(accounts.length >= 2, "Expected at least 2 unlocked Anvil accounts");
    const ownerWallet = accounts[0];
    const issuerWallet = accounts[1];

    const deployRes = await sendTx({
      from: ownerWallet,
      data: encodeDeployRegistryData(bytecode, ownerWallet),
    });
    const registryAddress = String(deployRes.receipt.contractAddress || "").toLowerCase();
    assert(registryAddress, "Failed to deploy CertChainRegistry");

    const issuerId = "org_indep_e2e";
    const batchId = "bat_indep_e2e_01";

    await sendTx({
      from: ownerWallet,
      to: registryAddress,
      data: encodeRegisterIssuerCalldata(issuerId),
    });
    await sendTx({
      from: ownerWallet,
      to: registryAddress,
      data: encodeAuthorizeIssuerWalletCalldata(issuerId, issuerWallet),
    });

    const validPdfBytes = Buffer.from(
      "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
      "utf8",
    );
    const tamperedPdfBytes = Buffer.from(validPdfBytes);
    tamperedPdfBytes[10] = 0x58;

    const validPdfPath = path.join(tmpDir, "valid.pdf");
    const tamperedPdfPath = path.join(tmpDir, "tampered.pdf");
    fs.writeFileSync(validPdfPath, validPdfBytes);
    fs.writeFileSync(tamperedPdfPath, tamperedPdfBytes);

    const anchor = normalizeAnchor({
      chainId: CHAIN_ID,
      registryAddress,
      batchId,
      issuerId,
    });

    const payload1 = normalizePayload({
      credentialId: "cred_indep_01",
      issuerId,
      holder: "Nguyễn Văn Hùng",
      courseId: "crs_indep_01",
      courseName: "Kiểm định Độc lập Chứng chỉ Số",
      result: "Xuất sắc (9.5/10)",
      issuedAt: "2026-12-01T10:00:00Z",
      expiresAt: "2032-12-01T10:00:00Z",
      nonce: "0xaaaaaaaaaaaaaaaa",
      pdfSha256: computePdfSha256(validPdfBytes),
    });

    const payload2 = normalizePayload({
      credentialId: "cred_indep_02",
      issuerId,
      holder: "Lê Thị Mai",
      courseId: "crs_indep_01",
      courseName: "Kiểm định Độc lập Chứng chỉ Số",
      result: "Khá (7.8/10)",
      issuedAt: "2026-12-01T10:00:00Z",
      expiresAt: null,
      nonce: "0xbbbbbbbbbbbbbbbb",
      pdfSha256: null,
    });

    const tree = buildMerkleTree([
      { key: "c1", anchor, payloadDigest: computePayloadDigest(payload1) },
      { key: "c2", anchor, payloadDigest: computePayloadDigest(payload2) },
    ]);

    await sendTx({
      from: issuerWallet,
      to: registryAddress,
      data: encodePublishBatchCalldata(issuerId, batchId, tree.root),
    });

    await sendTx({
      from: issuerWallet,
      to: registryAddress,
      data: encodeRevokeCredentialCalldata(batchId, tree.leaves.c2, tree.proofs.c2),
    });

    const pkg1 = {
      payload: payload1,
      anchor,
      proof: { leaf: tree.leaves.c1, path: tree.proofs.c1, root: tree.root },
    };
    const pkg1ReorderedNfd = {
      proof: { root: tree.root, path: tree.proofs.c1, leaf: tree.leaves.c1 },
      anchor: {
        issuerId: anchor.issuerId,
        batchId: anchor.batchId,
        registryAddress: anchor.registryAddress,
        chainId: anchor.chainId,
      },
      payload: {
        pdfSha256: payload1.pdfSha256,
        nonce: payload1.nonce,
        expiresAt: payload1.expiresAt,
        issuedAt: payload1.issuedAt,
        result: payload1.result,
        courseName: payload1.courseName,
        courseId: payload1.courseId,
        holder: payload1.holder.normalize("NFD"),
        issuerId: payload1.issuerId,
        credentialId: payload1.credentialId,
      },
    };
    const pkg2Revoked = {
      payload: payload2,
      anchor,
      proof: { leaf: tree.leaves.c2, path: tree.proofs.c2, root: tree.root },
    };

    const pkg1Path = path.join(tmpDir, "pkg1.json");
    const pkg1NfdPath = path.join(tmpDir, "pkg1-nfd.json");
    const pkg2Path = path.join(tmpDir, "pkg2-revoked.json");
    const trustPath = path.join(tmpDir, "trust-config.json");

    fs.writeFileSync(pkg1Path, JSON.stringify(pkg1, null, 2));
    fs.writeFileSync(pkg1NfdPath, JSON.stringify(pkg1ReorderedNfd, null, 2));
    fs.writeFileSync(pkg2Path, JSON.stringify(pkg2Revoked, null, 2));
    fs.writeFileSync(
      trustPath,
      JSON.stringify(
        {
          trustedChains: [
            { chainId: CHAIN_ID, registryAddress, rpcUrl: RPC_URL, label: "Anvil E2E" },
          ],
        },
        null,
        2,
      ),
    );

    process.stdout.write("[indep-e2e] Testing verifier-cli against live Anvil...\n");

    const cliValid = runCompiledCli([
      "--package",
      pkg1Path,
      "--pdf",
      validPdfPath,
      "--trust-config",
      trustPath,
      "--json",
    ]);
    assert.equal(cliValid.status, 0, `Expected CLI VALID exit 0, got ${cliValid.status}: ${cliValid.stderr}`);
    const validResult = JSON.parse(cliValid.stdout);
    assert.equal(validResult.status, "VALID");
    assert.equal(validResult.checks.every((c) => c.status === "PASS"), true);

    const cliNfd = runCompiledCli([
      "--package",
      pkg1NfdPath,
      "--pdf",
      validPdfPath,
      "--trust-config",
      trustPath,
      "--json",
    ]);
    assert.equal(cliNfd.status, 0, `Expected CLI NFD/JCS exit 0: ${cliNfd.stderr}`);
    assert.equal(JSON.parse(cliNfd.stdout).status, "VALID");

    const cliTamperedPdf = runCompiledCli([
      "--package",
      pkg1Path,
      "--pdf",
      tamperedPdfPath,
      "--trust-config",
      trustPath,
      "--json",
    ]);
    assert.equal(cliTamperedPdf.status, 1);
    const tamperedResult = JSON.parse(cliTamperedPdf.stdout);
    assert.equal(tamperedResult.status, "INVALID");
    assert.equal(tamperedResult.checks.find((c) => c.key === "pdf_sha256")?.status, "FAIL");

    const cliRevoked = runCompiledCli([
      "--package",
      pkg2Path,
      "--trust-config",
      trustPath,
      "--json",
    ]);
    assert.equal(cliRevoked.status, 1);
    const revokedResult = JSON.parse(cliRevoked.stdout);
    assert.equal(revokedResult.status, "REVOKED");
    assert.equal(revokedResult.checks.find((c) => c.key === "revocation")?.status, "FAIL");

    const cliWrongNetwork = runCompiledCli([
      "--package",
      pkg1Path,
      "--rpc",
      RPC_URL,
      "--chain-id",
      "84532",
      "--registry",
      registryAddress,
      "--json",
    ]);
    assert.equal(cliWrongNetwork.status, 1);
    assert.equal(JSON.parse(cliWrongNetwork.stdout).status, "INVALID");

    const cliDeadRpc = runCompiledCli([
      "--package",
      pkg1Path,
      "--rpc",
      "http://127.0.0.1:19999",
      "--chain-id",
      String(CHAIN_ID),
      "--registry",
      registryAddress,
      "--timeout-ms",
      "1000",
      "--json",
    ]);
    assert.equal(cliDeadRpc.status, 2, `Expected CLI INCOMPLETE exit 2, got ${cliDeadRpc.status}`);
    const deadResult = JSON.parse(cliDeadRpc.stdout);
    assert.equal(deadResult.status, "INCOMPLETE");
    assert.equal(deadResult.checks.find((c) => c.key === "on_chain_root")?.status, "UNAVAILABLE");

    process.stdout.write("[indep-e2e] Testing standalone verifier-web in Chromium against live Anvil...\n");
    const viteBin = path.join(VERIFIER_WEB_ROOT, "node_modules", "vite", "bin", "vite.js");
    viteChild = spawn(
      process.execPath,
      [viteBin, "--host", VERIFIER_WEB_HOST, "--port", String(VERIFIER_WEB_PORT), "--strictPort"],
      {
        cwd: VERIFIER_WEB_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    viteChild.stderr.on("data", (chunk) => {
      process.stderr.write(`[verifier-web-err] ${chunk.toString("utf8")}`);
    });
    await waitForHttpReady(VERIFIER_WEB_URL);

    const { chromium } = requireFromWeb("playwright");
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(VERIFIER_WEB_URL);

      await page.getByLabel("Chain ID tin cậy").fill(String(CHAIN_ID));
      await page.getByLabel("Địa chỉ CertChainRegistry").fill(registryAddress);
      await page.getByLabel("EVM RPC URL").fill(RPC_URL);
      await page.getByLabel("Nội dung JSON gói chứng chỉ").fill(JSON.stringify(pkg1, null, 2));
      await page.locator('input[accept*="pdf"]').setInputFiles(validPdfPath);

      await page.getByRole("button", { name: "Xác minh trực tiếp qua RPC" }).click();
      await page.getByText("HỢP LỆ (VALID)").waitFor({ state: "visible", timeout: 15000 });

      await page.locator('input[accept*="pdf"]').setInputFiles(tamperedPdfPath);
      await page.getByRole("button", { name: "Xác minh trực tiếp qua RPC" }).click();
      await page.getByText("KHÔNG HỢP LỆ (INVALID)").waitFor({ state: "visible", timeout: 15000 });

      await page.getByRole("button", { name: "Gỡ PDF" }).click();
      await page
        .getByLabel("Nội dung JSON gói chứng chỉ")
        .fill(JSON.stringify(pkg2Revoked, null, 2));
      await page.getByRole("button", { name: "Xác minh trực tiếp qua RPC" }).click();
      await page.getByText("ĐÃ THU HỒI (REVOKED)").waitFor({ state: "visible", timeout: 15000 });

      await page.getByLabel("EVM RPC URL").fill("http://127.0.0.1:19999");
      await page.getByLabel("RPC Timeout").fill("800");
      await page.getByLabel("Nội dung JSON gói chứng chỉ").fill(JSON.stringify(pkg1, null, 2));
      await page.getByRole("button", { name: "Xác minh trực tiếp qua RPC" }).click();
      await page
        .getByText("CHƯA HOÀN TẤT (INCOMPLETE)")
        .waitFor({ state: "visible", timeout: 15000 });
    } finally {
      await browser.close();
    }

    process.stdout.write(
      "[indep-e2e] PASS: verifier-cli and standalone verifier-web verified Anvil state directly with zero Backend API.\n",
    );
  } finally {
    stopChild(viteChild);
    stopChild(anvilChild);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

void main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack || err.message : String(err)}\n`);
  process.exit(1);
});

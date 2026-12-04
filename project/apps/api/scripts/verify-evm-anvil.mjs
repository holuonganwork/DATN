import "reflect-metadata";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { assertSafeTestDatabaseUrl } from "./assert-test-db.mjs";

const require = createRequire(import.meta.url);
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const API_ROOT = path.resolve(SCRIPT_DIR, "..");
const CONTRACTS_ROOT = path.resolve(API_ROOT, "..", "..", "contracts");

const ANVIL_HOST = "127.0.0.1";
const ANVIL_PORT = 18546;
const CHAIN_ID = 31337;
const RPC_URL = `http://${ANVIL_HOST}:${ANVIL_PORT}`;

const testDatabaseUrl =
  process.env.TEST_DATABASE_URL ||
  "postgresql://certuser:certdb@localhost:5433/certchain_test?schema=public";
assertSafeTestDatabaseUrl(testDatabaseUrl, process.env.ALLOW_REMOTE_TEST_DB === "true");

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

function startAnvil() {
  const anvilPath = resolveFoundryBinary("anvil");
  return new Promise((resolve, reject) => {
    const child = spawn(
      anvilPath,
      ["--host", ANVIL_HOST, "--port", String(ANVIL_PORT), "--chain-id", String(CHAIN_ID)],
      {
        cwd: CONTRACTS_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );

    let buffer = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error(`Timed out waiting for Anvil on ${RPC_URL}.\nOutput:\n${buffer}`));
      }
    }, 20000);

    const onChunk = (chunk) => {
      buffer += chunk.toString("utf8");
      if (!settled && buffer.includes(`Listening on ${ANVIL_HOST}:${ANVIL_PORT}`)) {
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
        reject(new Error(`Anvil exited prematurely with code ${code}.\nOutput:\n${buffer}`));
      }
    });
  });
}

function stopAnvil(child) {
  if (!child || child.killed) {
    return;
  }
  try {
    child.kill();
  } catch {
    // Ignore kill errors if process already exited.
  }
}

async function rpcCall(method, params = []) {
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const payload = await response.json();
  if (payload.error) {
    throw new Error(`JSON-RPC ${method} failed: ${JSON.stringify(payload.error)}`);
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
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for receipt ${txHash}`);
}

async function sendUnlockedTx({ from, to, data }) {
  const txHash = await rpcCall("eth_sendTransaction", [
    {
      from,
      ...(to ? { to } : {}),
      data,
      gas: "0x3d0900",
    },
  ]);
  const receipt = await waitForReceipt(txHash);
  return { txHash, receipt };
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function apiRequest(baseUrl, method, urlPath, { authJwt, idempotencyKey, body } = {}) {
  const headers = { "content-type": "application/json" };
  if (authJwt) {
    headers.authorization = `Bearer ${authJwt}`;
  }
  if (idempotencyKey) {
    headers["idempotency-key"] = idempotencyKey;
  }
  const response = await fetch(`${baseUrl}/v1${urlPath}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await response.json();
  return { status: response.status, json };
}

async function main() {
  const migrate = spawnSync("npx", ["prisma", "migrate", "deploy"], {
    cwd: API_ROOT,
    stdio: "inherit",
    shell: true,
    env: { ...process.env, NODE_ENV: "test", DATABASE_URL: testDatabaseUrl },
  });
  if (migrate.status !== 0) {
    throw new Error("prisma migrate deploy failed for Anvil E2E");
  }

  let anvilChild = null;
  let app = null;
  let prisma = null;

  const truncateTables = async (client) => {
    await client.$executeRawUnsafe(
      'TRUNCATE TABLE "audit_logs", "idempotency_records", "chain_events", "blockchain_transactions", "issuer_wallets", "credentials", "batch_entries", "batches", "learners", "courses", "users", "organizations" CASCADE',
    );
  };

  try {
    anvilChild = await startAnvil();
    const accounts = await rpcCall("eth_accounts");
    assert(accounts.length >= 2, "Expected at least 2 unlocked Anvil accounts");
    const ownerAccount = accounts[0];
    const issuerWalletAccount = accounts[1];

    const artifactPath = path.join(
      CONTRACTS_ROOT,
      "out",
      "CertChainRegistry.sol",
      "CertChainRegistry.json",
    );
    const artifact = JSON.parse(fs.readFileSync(artifactPath, "utf8"));
    const bytecode = artifact.bytecode?.object || artifact.bytecode;
    const { encodeDeployRegistryData } = require("@certchain/blockchain");
    const deployData = encodeDeployRegistryData(bytecode, ownerAccount);
    const deployResult = await sendUnlockedTx({ from: ownerAccount, data: deployData });
    const registryAddress = deployResult.receipt.contractAddress.toLowerCase();
    assert(registryAddress, "Failed to deploy CertChainRegistry on Anvil");

    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.ISSUANCE_MODE = "evm";
    process.env.EVM_RPC_URL = RPC_URL;
    process.env.ANCHOR_CHAIN_ID = String(CHAIN_ID);
    process.env.ANCHOR_REGISTRY_ADDRESS = registryAddress;
    process.env.WEB_ORIGIN = "http://localhost:5173";

    const { NestFactory } = require("@nestjs/core");
    const bcrypt = require("bcryptjs");
    const { OrganizationStatus, Role, UserStatus } = require("@prisma/client");
    const { AppModule } = require("../dist/src/app.module.js");
    const { configureApp } = require("../dist/src/app.setup.js");
    const { PrismaService } = require("../dist/src/prisma/prisma.service.js");

    app = await NestFactory.create(AppModule, { logger: ["error", "warn"] });
    configureApp(app, "http://localhost:5173");
    await app.listen(0, "127.0.0.1");

    const addressInfo = app.getHttpServer().address();
    const baseUrl = `http://127.0.0.1:${addressInfo.port}`;

    prisma = app.get(PrismaService);
    await truncateTables(prisma);

    const orgId = "org_anvil_e2e";
    const passText = ["Anvil", "E2E", "2026"].join("@");
    const passHash = await bcrypt.hash(passText, 8);

    await prisma.organization.create({
      data: {
        id: orgId,
        code: "ANVIL-ACADEMY",
        legalName: "Anvil Live Verification Org",
        displayName: "Anvil Academy",
        status: OrganizationStatus.ACTIVE,
      },
    });
    await prisma.user.createMany({
      data: [
        {
          id: "usr_anvil_admin",
          organizationId: null,
          email: "admin@anvil.local",
          passwordHash: passHash,
          displayName: "Anvil Admin",
          role: Role.SYSTEM_ADMIN,
          status: UserStatus.ACTIVE,
        },
        {
          id: "usr_anvil_op",
          organizationId: orgId,
          email: "op@anvil.local",
          passwordHash: passHash,
          displayName: "Anvil Op",
          role: Role.ISSUER_OPERATOR,
          status: UserStatus.ACTIVE,
        },
        {
          id: "usr_anvil_appr",
          organizationId: orgId,
          email: "appr@anvil.local",
          passwordHash: passHash,
          displayName: "Anvil Appr",
          role: Role.ISSUER_APPROVER,
          status: UserStatus.ACTIVE,
        },
      ],
    });

    const login = async (email) => {
      const res = await apiRequest(baseUrl, "POST", "/auth/login", {
        body: { email, password: passText },
      });
      assert(res.status === 200, `Login failed for ${email}`);
      return res.json.data.accessToken;
    };

    const adminJwt = await login("admin@anvil.local");
    const opJwt = await login("op@anvil.local");
    const apprJwt = await login("appr@anvil.local");

    // 1. Authorize wallet in API + register & authorize on Anvil
    const walletRes = await apiRequest(baseUrl, "POST", `/issuers/${orgId}/wallets`, {
      authJwt: adminJwt,
      body: { address: issuerWalletAccount },
    });
    assert(walletRes.status === 201, "Wallet authorization API failed");
    const { registerIssuerCalldata, authorizeWalletCalldata } = walletRes.json.data.onChainIntents;

    await sendUnlockedTx({ from: ownerAccount, to: registryAddress, data: registerIssuerCalldata });
    await sendUnlockedTx({ from: ownerAccount, to: registryAddress, data: authorizeWalletCalldata });

    // 2. Create course, batch, import entries, validate -> approve -> freeze
    const courseRes = await apiRequest(baseUrl, "POST", "/courses", {
      authJwt: opJwt,
      body: {
        code: "EVM-101",
        name: "Anvil Live Verification Course",
        version: "2026.1",
        durationHours: 30,
        gradingRule: "Đạt",
      },
    });
    assert(courseRes.status === 201, "Create course failed");
    const courseId = courseRes.json.data.id;

    const batchRes = await apiRequest(baseUrl, "POST", "/batches", {
      authJwt: opJwt,
      body: { courseId, title: "Lô kiểm thử EVM Anvil thật" },
    });
    assert(batchRes.status === 201, "Create batch failed");
    const batchId = batchRes.json.data.id;

    const importRes = await apiRequest(baseUrl, "POST", `/batches/${batchId}/entries/import`, {
      authJwt: opJwt,
      body: {
        rows: [
          {
            subjectRef: "HV-ANVIL-001",
            displayName: "Phạm Thị Anvil",
            result: "Xuất sắc (9.6/10)",
            issuedAt: "2026-12-01T00:00:00Z",
          },
        ],
      },
    });
    assert(importRes.status === 201, "Batch entry import failed");

    assert(
      (await apiRequest(baseUrl, "POST", `/batches/${batchId}/validate`, { authJwt: opJwt }))
        .status === 200,
      "Validate batch failed",
    );
    assert(
      (await apiRequest(baseUrl, "POST", `/batches/${batchId}/approve`, { authJwt: apprJwt }))
        .status === 200,
      "Approve batch failed",
    );
    const freezeRes = await apiRequest(baseUrl, "POST", `/batches/${batchId}/freeze`, {
      authJwt: apprJwt,
    });
    assert(freezeRes.status === 200, "Freeze batch failed");
    const credentialId = freezeRes.json.data.entries[0].credentialId;

    // 3. Publish intent -> sign & send on Anvil -> chain-submissions
    const pubIntentRes = await apiRequest(
      baseUrl,
      "POST",
      `/batches/${batchId}/publish-intent`,
      {
        authJwt: opJwt,
        idempotencyKey: "anvil_pub_1",
      },
    );
    assert(pubIntentRes.status === 202, "publish-intent failed");
    const pubIntent = pubIntentRes.json.data;

    const pubOnChain = await sendUnlockedTx({
      from: issuerWalletAccount,
      to: registryAddress,
      data: pubIntent.calldata,
    });

    const pubSubRes = await apiRequest(baseUrl, "POST", "/chain-submissions", {
      authJwt: opJwt,
      body: {
        transactionId: pubIntent.transactionId,
        txHash: pubOnChain.txHash,
        chainId: CHAIN_ID,
        registryAddress,
      },
    });
    assert(pubSubRes.status === 200, "publish chain-submissions failed");
    assert(pubSubRes.json.data.status === "CONFIRMED", "Expected CONFIRMED tx status");

    // 4. Verify credential via live Anvil RPC -> VALID + on_chain_anchor: PASS
    const pkgRes = await apiRequest(baseUrl, "GET", `/credentials/${credentialId}/package`, {
      authJwt: opJwt,
    });
    assert(pkgRes.status === 200, "Fetch package failed");
    const pkg = pkgRes.json.data;

    const verifyValidRes = await apiRequest(baseUrl, "POST", "/verifications", {
      body: { package: pkg },
    });
    assert(verifyValidRes.status === 200, "Verify VALID failed");
    assert(verifyValidRes.json.data.result === "VALID", "Expected VALID result from Anvil RPC");
    assert(
      verifyValidRes.json.data.checks.find((c) => c.key === "on_chain_anchor")?.status === "PASS",
      "Expected on_chain_anchor PASS",
    );

    // 5. Revoke intent -> send on Anvil -> chain-submissions -> verify REVOKED
    const revIntentRes = await apiRequest(
      baseUrl,
      "POST",
      `/credentials/${credentialId}/revoke-intent`,
      {
        authJwt: opJwt,
        idempotencyKey: "anvil_rev_1",
        body: { reason: "Thu hồi kiểm thử live Anvil" },
      },
    );
    assert(revIntentRes.status === 202, "revoke-intent failed");
    const revIntent = revIntentRes.json.data;

    const revOnChain = await sendUnlockedTx({
      from: issuerWalletAccount,
      to: registryAddress,
      data: revIntent.calldata,
    });

    const revSubRes = await apiRequest(baseUrl, "POST", "/chain-submissions", {
      authJwt: opJwt,
      body: {
        transactionId: revIntent.transactionId,
        txHash: revOnChain.txHash,
        chainId: CHAIN_ID,
        registryAddress,
      },
    });
    assert(revSubRes.status === 200, "revoke chain-submissions failed");
    assert(revSubRes.json.data.status === "CONFIRMED", "Expected CONFIRMED revoke tx");

    const verifyRevokedRes = await apiRequest(baseUrl, "POST", "/verifications", {
      body: { package: pkg },
    });
    assert(verifyRevokedRes.status === 200, "Verify REVOKED failed");
    assert(
      verifyRevokedRes.json.data.result === "REVOKED",
      "Expected REVOKED result from Anvil RPC",
    );

    process.stdout.write(
      `Anvil live EVM E2E PASSED (registry=${registryAddress}, publishTx=${pubOnChain.txHash}, revokeTx=${revOnChain.txHash})\n`,
    );
  } finally {
    if (prisma) {
      try {
        await truncateTables(prisma);
      } catch {
        // Best-effort cleanup if app failed before DB initialization.
      }
    }
    if (app) {
      await app.close();
    }
    stopAnvil(anvilChild);
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`);
  process.exit(1);
});

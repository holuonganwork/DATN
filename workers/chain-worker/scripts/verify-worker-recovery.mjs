import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  BatchStatus,
  BlockchainOperation,
  BlockchainTxStatus,
  CourseStatus,
  CredentialStatus,
  OrganizationStatus,
  PrismaClient,
  Role,
  UserStatus,
} from "@prisma/client";
import {
  EvmBlockchainGateway,
  encodeAuthorizeIssuerWalletCalldata,
  encodeDeployRegistryData,
  encodePublishBatchCalldata,
  encodeRegisterIssuerCalldata,
  encodeRevokeCredentialCalldata,
} from "@certchain/blockchain";
import { buildMerkleTree, computePayloadDigest, normalizePayload } from "@certchain/credential-core";
import { WorkerHealthServer } from "../dist/src/health-server.js";
import { WorkerLogger } from "../dist/src/logger.js";
import { WorkerMetrics } from "../dist/src/metrics.js";
import { WorkerQueueManager } from "../dist/src/queues.js";
import { ChainReconciler } from "../dist/src/reconciler.js";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKER_ROOT = path.resolve(SCRIPT_DIR, "..");
const CONTRACTS_ROOT = path.resolve(WORKER_ROOT, "..", "..", "contracts");

const ANVIL_HOST = "127.0.0.1";
const ANVIL_PORT = 18549;
const RPC_URL = `http://${ANVIL_HOST}:${ANVIL_PORT}`;
const CHAIN_ID = 31337;
const REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";
const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  "postgresql://certuser:certdb@localhost:5433/certchain_test?schema=public";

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
      { cwd: CONTRACTS_ROOT, stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    let buffer = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error(`Timed out waiting for Anvil on ${RPC_URL}\n${buffer}`));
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
    throw new Error(`JSON-RPC ${method} failed: ${JSON.stringify(payload.error)}`);
  }
  return payload.result;
}

async function waitForReceipt(txHash) {
  for (let i = 0; i < 40; i += 1) {
    const receipt = await rpcCall("eth_getTransactionReceipt", [txHash]);
    if (receipt) {
      if (receipt.status !== "0x1") {
        throw new Error(`Tx reverted: ${txHash}`);
      }
      return receipt;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timeout waiting for receipt ${txHash}`);
}

async function waitUntil(fn, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out waiting for condition");
}

async function main() {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } });
  await prisma.$connect();

  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "indexer_checkpoints",
      "chain_events",
      "blockchain_transactions",
      "issuer_wallets",
      "audit_logs",
      "idempotency_records",
      "credentials",
      "batch_entries",
      "batches",
      "learners",
      "courses",
      "users",
      "organizations"
    RESTART IDENTITY CASCADE
  `);

  const anvil = await startAnvil();
  let queues = null;
  let healthServer = null;

  try {
    const accounts = await rpcCall("eth_accounts");
    const adminAccount = accounts[0];
    const issuerAccount = accounts[1];

    const artifact = JSON.parse(
      fs.readFileSync(
        path.join(CONTRACTS_ROOT, "out", "CertChainRegistry.sol", "CertChainRegistry.json"),
        "utf8",
      ),
    );
    const deployData = encodeDeployRegistryData(artifact.bytecode.object, adminAccount);
    const deployTx = await rpcCall("eth_sendTransaction", [{ from: adminAccount, data: deployData }]);
    const deployReceipt = await waitForReceipt(deployTx);
    const registryAddress = deployReceipt.contractAddress.toLowerCase();

    const issuerId = "org_live_wkr_01";
    const batchId = "bat_live_wkr_01";
    const batchId2 = "bat_live_wkr_02";

    const regTx = await rpcCall("eth_sendTransaction", [
      { from: adminAccount, to: registryAddress, data: encodeRegisterIssuerCalldata(issuerId) },
    ]);
    await waitForReceipt(regTx);
    const authTx = await rpcCall("eth_sendTransaction", [
      {
        from: adminAccount,
        to: registryAddress,
        data: encodeAuthorizeIssuerWalletCalldata(issuerId, issuerAccount),
      },
    ]);
    await waitForReceipt(authTx);

    const payload1 = normalizePayload({
      credentialId: "cred_live_wkr_01",
      issuerId,
      holder: "Nguyễn Văn Minh",
      courseId: "crs_live_wkr_01",
      courseName: "An toàn Blockchain",
      result: "9.5",
      issuedAt: "2026-12-01T00:00:00Z",
      expiresAt: null,
      nonce: "n_live_wkr_01",
      pdfSha256: null,
    });
    const digest1 = computePayloadDigest(payload1);
    const tree1 = buildMerkleTree([
      {
        key: "ent_live_wkr_01",
        anchor: { chainId: CHAIN_ID, registryAddress, batchId, issuerId },
        payloadDigest: digest1,
      },
    ]);

    const payload2 = normalizePayload({
      credentialId: "cred_live_wkr_02",
      issuerId,
      holder: "Trần Thị Lan",
      courseId: "crs_live_wkr_01",
      courseName: "An toàn Blockchain",
      result: "9.0",
      issuedAt: "2026-12-01T00:00:00Z",
      expiresAt: null,
      nonce: "n_live_wkr_02",
      pdfSha256: null,
    });
    const digest2 = computePayloadDigest(payload2);
    const tree2 = buildMerkleTree([
      {
        key: "ent_live_wkr_02",
        anchor: { chainId: CHAIN_ID, registryAddress, batchId: batchId2, issuerId },
        payloadDigest: digest2,
      },
    ]);

    await prisma.organization.create({
      data: {
        id: issuerId,
        code: "LIVE-WKR",
        legalName: "Live Worker Academy",
        displayName: "Live Worker Academy",
        status: OrganizationStatus.ACTIVE,
      },
    });
    await prisma.user.create({
      data: {
        id: "usr_live_wkr_01",
        organizationId: issuerId,
        email: "op@livewkr.local",
        passwordHash: ["hash", "live", "wkr"].join("_"),
        displayName: "Live Op",
        role: Role.ISSUER_OPERATOR,
        status: UserStatus.ACTIVE,
      },
    });
    await prisma.course.create({
      data: {
        id: "crs_live_wkr_01",
        organizationId: issuerId,
        code: "BLK-202",
        name: "An toàn Blockchain",
        version: "1.0",
        durationHours: 24,
        gradingRule: "Pass",
        status: CourseStatus.ACTIVE,
      },
    });
    await prisma.learner.createMany({
      data: [
        { id: "lrn_live_01", organizationId: issuerId, subjectRef: "HV-L-01", displayName: "Nguyễn Văn Minh" },
        { id: "lrn_live_02", organizationId: issuerId, subjectRef: "HV-L-02", displayName: "Trần Thị Lan" },
      ],
    });
    await prisma.batch.createMany({
      data: [
        {
          id: batchId,
          code: "BATCH-LIVE-01",
          organizationId: issuerId,
          courseId: "crs_live_wkr_01",
          title: "Live Batch 1",
          status: BatchStatus.PENDING_CHAIN,
          entryCount: 1,
          merkleRoot: tree1.root,
          inputDigest: `0x${"7".repeat(64)}`,
          anchorChainId: CHAIN_ID,
          anchorRegistryAddress: registryAddress,
          createdById: "usr_live_wkr_01",
        },
        {
          id: batchId2,
          code: "BATCH-LIVE-02",
          organizationId: issuerId,
          courseId: "crs_live_wkr_01",
          title: "Live Batch 2",
          status: BatchStatus.FROZEN,
          entryCount: 1,
          merkleRoot: tree2.root,
          inputDigest: `0x${"8".repeat(64)}`,
          anchorChainId: CHAIN_ID,
          anchorRegistryAddress: registryAddress,
          createdById: "usr_live_wkr_01",
        },
      ],
    });
    await prisma.batchEntry.createMany({
      data: [
        {
          id: "ent_live_wkr_01",
          batchId,
          learnerId: "lrn_live_01",
          credentialId: "cred_live_wkr_01",
          subjectRefSnapshot: "HV-L-01",
          holderNameSnapshot: "Nguyễn Văn Minh",
          courseNameSnapshot: "An toàn Blockchain",
          result: "9.5",
          issuedAt: new Date("2026-12-01T00:00:00Z"),
          nonce: "n_live_wkr_01",
          validationErrors: [],
          payloadDigest: digest1,
          leaf: tree1.leaves.ent_live_wkr_01,
          proofJson: tree1.proofs.ent_live_wkr_01,
        },
        {
          id: "ent_live_wkr_02",
          batchId: batchId2,
          learnerId: "lrn_live_02",
          credentialId: "cred_live_wkr_02",
          subjectRefSnapshot: "HV-L-02",
          holderNameSnapshot: "Trần Thị Lan",
          courseNameSnapshot: "An toàn Blockchain",
          result: "9.0",
          issuedAt: new Date("2026-12-01T00:00:00Z"),
          nonce: "n_live_wkr_02",
          validationErrors: [],
          payloadDigest: digest2,
          leaf: tree2.leaves.ent_live_wkr_02,
          proofJson: tree2.proofs.ent_live_wkr_02,
        },
      ],
    });
    await prisma.credential.createMany({
      data: [
        {
          id: "cred_live_wkr_01",
          code: "CERT-LIVE-0001",
          organizationId: issuerId,
          batchId,
          batchEntryId: "ent_live_wkr_01",
          learnerId: "lrn_live_01",
          status: CredentialStatus.PREPARED,
          payloadDigest: digest1,
          leaf: tree1.leaves.ent_live_wkr_01,
          issuedAt: new Date("2026-12-01T00:00:00Z"),
        },
        {
          id: "cred_live_wkr_02",
          code: "CERT-LIVE-0002",
          organizationId: issuerId,
          batchId: batchId2,
          batchEntryId: "ent_live_wkr_02",
          learnerId: "lrn_live_02",
          status: CredentialStatus.PREPARED,
          payloadDigest: digest2,
          leaf: tree2.leaves.ent_live_wkr_02,
          issuedAt: new Date("2026-12-01T00:00:00Z"),
        },
      ],
    });

    // 1. Publish Batch 1 on-chain & process via BullMQ queue worker
    const pubTxHash1 = await rpcCall("eth_sendTransaction", [
      {
        from: issuerAccount,
        to: registryAddress,
        data: encodePublishBatchCalldata(issuerId, batchId, tree1.root),
      },
    ]);
    await waitForReceipt(pubTxHash1);

    await prisma.blockchainTransaction.create({
      data: {
        id: "tx_live_pub_01",
        operation: BlockchainOperation.PUBLISH_BATCH,
        chainId: CHAIN_ID,
        registryAddress,
        organizationId: issuerId,
        batchId,
        walletAddress: issuerAccount.toLowerCase(),
        idempotencyKey: "idem-live-pub-01",
        calldata: "0x01",
        txHash: pubTxHash1.toLowerCase(),
        status: BlockchainTxStatus.SUBMITTED,
      },
    });

    const gateway = new EvmBlockchainGateway({ rpcUrl: RPC_URL, timeoutMs: 5000 });
    const logger = new WorkerLogger();
    const metrics = new WorkerMetrics();
    const reconciler = new ChainReconciler({
      prisma,
      gateway,
      chainId: CHAIN_ID,
      registryAddress,
      logger,
      metrics,
    });

    queues = new WorkerQueueManager({
      redisUrl: REDIS_URL,
      reconciler,
      logger,
      maxRetries: 3,
      backoffMs: 200,
    });
    healthServer = new WorkerHealthServer({
      port: 0,
      prisma,
      pingRedis: () => queues.pingRedis(),
      chainId: CHAIN_ID,
      registryAddress,
      metrics,
    });
    const healthPort = await healthServer.start();

    await queues.enqueuePublishCheck({ transactionId: "tx_live_pub_01", correlationId: "live-cor-1" });
    await waitUntil(async () => {
      const b = await prisma.batch.findUnique({ where: { id: batchId } });
      return b?.status === BatchStatus.CONFIRMED;
    });
    await reconciler.syncChainEvents("live-sync-1");

    const healthRes = await fetch(`http://127.0.0.1:${healthPort}/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.status, "ok");
    assert.equal(healthBody.redis, "up");

    const metricsRes = await fetch(`http://127.0.0.1:${healthPort}/metrics`);
    assert.equal(metricsRes.status, 200);
    const metricsText = await metricsRes.text();
    assert.match(metricsText, /certchain_worker_jobs_confirmed_total 1/);

    // 2. Simulate worker downtime: close queues/healthServer, publish Batch 2 & revoke Cred 1 on Anvil
    await healthServer.close();
    await queues.close();
    healthServer = null;
    queues = null;

    const pubTxHash2 = await rpcCall("eth_sendTransaction", [
      {
        from: issuerAccount,
        to: registryAddress,
        data: encodePublishBatchCalldata(issuerId, batchId2, tree2.root),
      },
    ]);
    await waitForReceipt(pubTxHash2);

    const revTxHash1 = await rpcCall("eth_sendTransaction", [
      {
        from: issuerAccount,
        to: registryAddress,
        data: encodeRevokeCredentialCalldata(
          batchId,
          tree1.leaves.ent_live_wkr_01,
          tree1.proofs.ent_live_wkr_01,
        ),
      },
    ]);
    await waitForReceipt(revTxHash1);

    // 3. Restart worker reconciler -> backfill from checkpoint catches Batch 2 + Revoke 1 with 0 duplicates
    const restartedReconciler = new ChainReconciler({
      prisma,
      gateway,
      chainId: CHAIN_ID,
      registryAddress,
      logger,
      metrics: new WorkerMetrics(),
    });
    const syncRes = await restartedReconciler.syncChainEvents("live-restart-backfill");
    assert.equal(syncRes.ok, true);
    assert.equal(syncRes.indexedCount, 2);

    const b2 = await prisma.batch.findUniqueOrThrow({ where: { id: batchId2 } });
    const c1 = await prisma.credential.findUniqueOrThrow({ where: { id: "cred_live_wkr_01" } });
    const c2 = await prisma.credential.findUniqueOrThrow({ where: { id: "cred_live_wkr_02" } });
    assert.equal(b2.status, BatchStatus.CONFIRMED);
    assert.equal(c1.status, CredentialStatus.REVOKED);
    assert.equal(c2.status, CredentialStatus.ISSUED);

    // Re-sync immediately -> 0 new events, 0 duplicates inserted
    const syncResAgain = await restartedReconciler.syncChainEvents("live-restart-idempotent");
    assert.equal(syncResAgain.indexedCount, 0);
    const totalEvents = await prisma.chainEvent.count();
    assert.equal(totalEvents, 5);

    process.stdout.write(
      `[OK] T-008 Live Worker Recovery E2E passed (events=${totalEvents}, batch2=CONFIRMED, cred1=REVOKED).\n`,
    );
  } finally {
    if (healthServer) await healthServer.close();
    if (queues) await queues.close();
    await prisma.$disconnect();
    anvil.kill();
  }
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack || err.message : String(err)}\n`);
  process.exit(1);
});

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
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
import { MockBlockchainGateway } from "@certchain/blockchain";
import { WorkerLogger } from "../src/logger";
import { WorkerMetrics } from "../src/metrics";
import { ChainReconciler, RetryableChainError } from "../src/reconciler";

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  "postgresql://certuser:certdb@localhost:5433/certchain_test?schema=public";

const CHAIN_ID = 31337;
const REGISTRY_ADDRESS = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const ISSUER_WALLET = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const MERKLE_ROOT = `0x${"1".repeat(64)}`;
const LEAF_HEX = `0x${"2".repeat(64)}`;
const TX_HASH_PUB = `0x${"a".repeat(64)}`;
const TX_HASH_REV = `0x${"b".repeat(64)}`;

describe("ChainReconciler (T-008)", () => {
  const prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } });
  const gateway = new MockBlockchainGateway();
  let metrics: WorkerMetrics;
  let logger: WorkerLogger;
  let reconciler: ChainReconciler;

  async function truncateAll(): Promise<void> {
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
  }

  async function seedBatchAndTx(txStatus: BlockchainTxStatus = BlockchainTxStatus.SUBMITTED) {
    await prisma.organization.create({
      data: {
        id: "org_wkr_01",
        code: "WKR-ORG",
        legalName: "Worker Test Org",
        displayName: "Worker Test Org",
        status: OrganizationStatus.ACTIVE,
      },
    });
    await prisma.user.create({
      data: {
        id: "usr_wkr_01",
        organizationId: "org_wkr_01",
        email: "op@wkr.local",
        passwordHash: ["hash", "placeholder", "unit"].join("_"),
        displayName: "Worker Op",
        role: Role.ISSUER_OPERATOR,
        status: UserStatus.ACTIVE,
      },
    });
    await prisma.course.create({
      data: {
        id: "crs_wkr_01",
        organizationId: "org_wkr_01",
        code: "WKR-101",
        name: "Worker Recovery",
        version: "1.0",
        durationHours: 10,
        gradingRule: "Pass",
        status: CourseStatus.ACTIVE,
      },
    });
    await prisma.learner.create({
      data: {
        id: "lrn_wkr_01",
        organizationId: "org_wkr_01",
        subjectRef: "HV-WKR-01",
        displayName: "Hoc Vien Test",
      },
    });
    await prisma.batch.create({
      data: {
        id: "bat_wkr_01",
        code: "BATCH-WKR-01",
        organizationId: "org_wkr_01",
        courseId: "crs_wkr_01",
        title: "Worker Test Batch",
        status: BatchStatus.PENDING_CHAIN,
        entryCount: 1,
        merkleRoot: MERKLE_ROOT,
        inputDigest: `0x${"3".repeat(64)}`,
        anchorChainId: CHAIN_ID,
        anchorRegistryAddress: REGISTRY_ADDRESS,
        createdById: "usr_wkr_01",
      },
    });
    await prisma.batchEntry.create({
      data: {
        id: "ent_wkr_01",
        batchId: "bat_wkr_01",
        learnerId: "lrn_wkr_01",
        credentialId: "cred_wkr_01",
        subjectRefSnapshot: "HV-WKR-01",
        holderNameSnapshot: "Hoc Vien Test",
        courseNameSnapshot: "Worker Recovery",
        result: "9.0",
        issuedAt: new Date("2026-12-01T00:00:00Z"),
        nonce: "nonce_wkr_01",
        validationErrors: [],
        payloadDigest: `0x${"4".repeat(64)}`,
        leaf: LEAF_HEX,
        proofJson: [],
      },
    });
    await prisma.credential.create({
      data: {
        id: "cred_wkr_01",
        code: "CERT-WKR1-0001",
        organizationId: "org_wkr_01",
        batchId: "bat_wkr_01",
        batchEntryId: "ent_wkr_01",
        learnerId: "lrn_wkr_01",
        status: CredentialStatus.PREPARED,
        payloadDigest: `0x${"4".repeat(64)}`,
        leaf: LEAF_HEX,
        issuedAt: new Date("2026-12-01T00:00:00Z"),
      },
    });
    await prisma.blockchainTransaction.create({
      data: {
        id: "tx_wkr_pub_01",
        operation: BlockchainOperation.PUBLISH_BATCH,
        chainId: CHAIN_ID,
        registryAddress: REGISTRY_ADDRESS,
        organizationId: "org_wkr_01",
        batchId: "bat_wkr_01",
        walletAddress: ISSUER_WALLET,
        idempotencyKey: "idem-wkr-pub-01",
        calldata: "0x1234",
        txHash: TX_HASH_PUB,
        status: txStatus,
      },
    });
  }

  before(async () => {
    await prisma.$connect();
  });

  after(async () => {
    await truncateAll();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await truncateAll();
    gateway.reset();
    gateway.authorizeWallet("org_wkr_01", ISSUER_WALLET);
    metrics = new WorkerMetrics();
    logger = new WorkerLogger();
    reconciler = new ChainReconciler({
      prisma,
      gateway,
      chainId: CHAIN_ID,
      registryAddress: REGISTRY_ADDRESS,
      blockChunkSize: 50,
      logger,
      metrics,
    });
  });

  it("retries with UNKNOWN on RPC outage without marking batch CONFIRMED, then recovers", async () => {
    await seedBatchAndTx(BlockchainTxStatus.SUBMITTED);
    gateway.setScenario("rpc-unavailable");

    await assert.rejects(
      () => reconciler.processTransactionJob({ transactionId: "tx_wkr_pub_01", correlationId: "cor-1" }),
      RetryableChainError,
    );

    const duringOutageTx = await prisma.blockchainTransaction.findUniqueOrThrow({
      where: { id: "tx_wkr_pub_01" },
    });
    const duringOutageBatch = await prisma.batch.findUniqueOrThrow({
      where: { id: "bat_wkr_01" },
    });
    assert.equal(duringOutageTx.status, BlockchainTxStatus.UNKNOWN);
    assert.equal(duringOutageTx.retryCount, 1);
    assert.equal(duringOutageBatch.status, BatchStatus.PENDING_CHAIN);
    assert.equal(metrics.rpcErrorsTotal, 1);
    assert.equal(metrics.retriesTotal, 1);

    // RPC comes back online
    gateway.setScenario("success");
    const verdict = await reconciler.processTransactionJob({
      transactionId: "tx_wkr_pub_01",
      correlationId: "cor-2",
    });
    assert.equal(verdict, "CONFIRMED");

    const afterBatch = await prisma.batch.findUniqueOrThrow({ where: { id: "bat_wkr_01" } });
    const afterCred = await prisma.credential.findUniqueOrThrow({ where: { id: "cred_wkr_01" } });
    assert.equal(afterBatch.status, BatchStatus.CONFIRMED);
    assert.equal(afterCred.status, CredentialStatus.ISSUED);
  });

  it("marks FAILED on reverted transaction and never marks batch CONFIRMED", async () => {
    await seedBatchAndTx(BlockchainTxStatus.SUBMITTED);
    gateway.setScenario("revert");

    const verdict = await reconciler.processTransactionJob({
      transactionId: "tx_wkr_pub_01",
      correlationId: "cor-rev",
    });
    assert.equal(verdict, "FAILED");

    const afterTx = await prisma.blockchainTransaction.findUniqueOrThrow({
      where: { id: "tx_wkr_pub_01" },
    });
    const afterBatch = await prisma.batch.findUniqueOrThrow({ where: { id: "bat_wkr_01" } });
    assert.equal(afterTx.status, BlockchainTxStatus.FAILED);
    assert.equal(afterTx.failureCode, "TX_REVERTED");
    assert.equal(afterBatch.status, BatchStatus.FAILED);
  });

  it("deduplicates repeated events and backfills missed BatchPublished + CredentialRevoked from checkpoint", async () => {
    await seedBatchAndTx(BlockchainTxStatus.SUBMITTED);

    // Emit events while worker was offline (checkpoint starts at block 0)
    gateway.advanceBlock(5);
    gateway.seedEvent({
      chainId: CHAIN_ID,
      contractAddress: REGISTRY_ADDRESS,
      blockNumber: 105,
      txHash: TX_HASH_PUB,
      logIndex: 0,
      eventName: "BatchPublished",
      payload: {
        batchId: "bat_wkr_01",
        issuerId: "org_wkr_01",
        merkleRoot: MERKLE_ROOT,
        publishedBy: ISSUER_WALLET,
        publishedAt: Math.floor(Date.now() / 1000),
      },
    });
    gateway.seedEvent({
      chainId: CHAIN_ID,
      contractAddress: REGISTRY_ADDRESS,
      blockNumber: 106,
      txHash: TX_HASH_REV,
      logIndex: 0,
      eventName: "CredentialRevoked",
      payload: {
        batchId: "bat_wkr_01",
        issuerId: "org_wkr_01",
        leaf: LEAF_HEX,
        revokedBy: ISSUER_WALLET,
        revokedAt: Math.floor(Date.now() / 1000),
      },
    });

    const firstSync = await reconciler.syncChainEvents("cor-sync-1");
    assert.equal(firstSync.ok, true);
    assert.equal(firstSync.indexedCount, 2);
    assert.equal(firstSync.deduplicatedCount, 0);

    const credAfterSync = await prisma.credential.findUniqueOrThrow({ where: { id: "cred_wkr_01" } });
    const batchAfterSync = await prisma.batch.findUniqueOrThrow({ where: { id: "bat_wkr_01" } });
    assert.equal(batchAfterSync.status, BatchStatus.CONFIRMED);
    assert.equal(credAfterSync.status, CredentialStatus.REVOKED);

    // Rewind checkpoint to 0 and replay all events -> zero duplicates created
    await prisma.indexerCheckpoint.update({
      where: {
        chainId_contractAddress: {
          chainId: CHAIN_ID,
          contractAddress: REGISTRY_ADDRESS,
        },
      },
      data: { lastProcessedBlock: 0, lastProcessedLogIndex: -1 },
    });

    const replaySync = await reconciler.syncChainEvents("cor-sync-replay");
    assert.equal(replaySync.ok, true);
    assert.equal(replaySync.indexedCount, 0);
    assert.equal(replaySync.deduplicatedCount, 2);

    const eventCount = await prisma.chainEvent.count();
    const auditCount = await prisma.auditLog.count();
    assert.equal(eventCount, 2);
    assert.equal(auditCount, 2);
    assert.equal(metrics.eventsDeduplicated, 2);
  });
});

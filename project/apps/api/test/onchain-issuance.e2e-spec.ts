import { randomBytes } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { OrganizationStatus, Role, UserStatus } from "@prisma/client";
import * as bcrypt from "bcryptjs";
import request from "supertest";
import { MockBlockchainGateway } from "@certchain/blockchain";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/app.setup";
import { AppEnv, validateEnv } from "../src/config/env.schema";
import { BLOCKCHAIN_GATEWAY } from "../src/modules/blockchain/blockchain.tokens";
import { PrismaService } from "../src/prisma/prisma.service";
import { assertSafeTestDatabaseUrl } from "./test-db-guard";

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL =
    "postgresql://certuser:certdb@localhost:5433/certchain_test?schema=public";
}
assertSafeTestDatabaseUrl(process.env.DATABASE_URL);

const makeCredentialValue = (tag: string): string => ["OnChain", tag, "2026"].join("@");

interface Envelope<T> {
  data: T;
  meta: { correlationId: string };
}

interface ErrorEnvelope {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

describe("On-Chain Issuance, Wallets, Bulk Import & RPC Verification (E2E Mock Mode)", () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let gateway: MockBlockchainGateway;

  const orgAId = "org_onchain_a";
  const orgBId = "org_onchain_b";
  const walletA1 = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
  const walletA2 = "0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc";
  const registryAddr = "0x0000000000000000000000000000000000000000";

  let adminJwt = "";
  let opAJwt = "";
  let apprAJwt = "";
  let courseAId = "";

  const truncateAllTables = async (): Promise<void> => {
    assertSafeTestDatabaseUrl(process.env.DATABASE_URL);
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "audit_logs", "idempotency_records", "chain_events", "blockchain_transactions", "issuer_wallets", "credentials", "batch_entries", "batches", "learners", "courses", "users", "organizations" CASCADE',
    );
  };

  const signIn = async (email: string, secretInput: string): Promise<string> => {
    const res = await request(app.getHttpServer())
      .post("/v1/auth/login")
      .send({ email, password: secretInput })
      .expect(200);
    return (res.body as Envelope<{ accessToken: string }>).data.accessToken;
  };

  beforeAll(async () => {
    const validatedEnv = validateEnv({ ...process.env, ISSUANCE_MODE: "mock" });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(ConfigService)
      .useValue({
        get: <K extends keyof AppEnv>(key: K): AppEnv[K] => validatedEnv[key],
      })
      .compile();

    app = moduleRef.createNestApplication();
    configureApp(app, "http://localhost:5173");
    await app.init();

    prisma = app.get(PrismaService);
    gateway = app.get<MockBlockchainGateway>(BLOCKCHAIN_GATEWAY);
    gateway.reset();

    await truncateAllTables();

    await prisma.organization.createMany({
      data: [
        {
          id: orgAId,
          code: "ONCHAIN_A",
          legalName: "Đơn vị On-Chain A",
          displayName: "Đơn vị On-Chain A",
          status: OrganizationStatus.ACTIVE,
        },
        {
          id: orgBId,
          code: "ONCHAIN_B",
          legalName: "Đơn vị On-Chain B",
          displayName: "Đơn vị On-Chain B",
          status: OrganizationStatus.ACTIVE,
        },
      ],
    });

    const userHash = await bcrypt.hash(makeCredentialValue("User"), 8);
    await prisma.user.createMany({
      data: [
        {
          id: "usr_oc_admin",
          organizationId: null,
          email: "admin@onchain.local",
          passwordHash: userHash,
          displayName: "Admin On-Chain",
          role: Role.SYSTEM_ADMIN,
          status: UserStatus.ACTIVE,
        },
        {
          id: "usr_oc_op_a",
          organizationId: orgAId,
          email: "op-a@onchain.local",
          passwordHash: userHash,
          displayName: "Op A",
          role: Role.ISSUER_OPERATOR,
          status: UserStatus.ACTIVE,
        },
        {
          id: "usr_oc_appr_a",
          organizationId: orgAId,
          email: "appr-a@onchain.local",
          passwordHash: userHash,
          displayName: "Appr A",
          role: Role.ISSUER_APPROVER,
          status: UserStatus.ACTIVE,
        },
      ],
    });

    adminJwt = await signIn("admin@onchain.local", makeCredentialValue("User"));
    opAJwt = await signIn("op-a@onchain.local", makeCredentialValue("User"));
    apprAJwt = await signIn("appr-a@onchain.local", makeCredentialValue("User"));

    const courseRes = await request(app.getHttpServer())
      .post("/v1/courses")
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({
        code: "OC-101",
        name: "Smart Contract & Merkle Proofs",
        version: "2026.1",
        durationHours: 60,
        gradingRule: "Đạt >= 7.0",
      })
      .expect(201);
    courseAId = (courseRes.body as Envelope<{ id: string }>).data.id;
  });

  afterAll(async () => {
    if (prisma) {
      await truncateAllTables();
    }
    if (app) {
      await app.close();
    }
  });

  it("1. Manages issuer wallet authorization, rotation, cross-org uniqueness, and revocation", async () => {
    const authRes = await request(app.getHttpServer())
      .post(`/v1/issuers/${orgAId}/wallets`)
      .set("Authorization", `Bearer ${adminJwt}`)
      .send({ address: walletA1 })
      .expect(201);

    const authBody = (
      authRes.body as Envelope<{
        wallet: { id: string; address: string; status: string };
        onChainIntents: { registerIssuerCalldata: string; authorizeWalletCalldata: string };
      }>
    ).data;
    expect(authBody.wallet.address).toBe(walletA1);
    expect(authBody.wallet.status).toBe("AUTHORIZED");
    expect(authBody.onChainIntents.registerIssuerCalldata).toMatch(/^0x[a-f0-9]+$/);
    expect(authBody.onChainIntents.authorizeWalletCalldata).toMatch(/^0x[a-f0-9]+$/);

    // Cross-organization duplicate wallet is rejected
    await request(app.getHttpServer())
      .post(`/v1/issuers/${orgBId}/wallets`)
      .set("Authorization", `Bearer ${adminJwt}`)
      .send({ address: walletA1 })
      .expect(409);

    // Rotating to walletA2 revokes walletA1 cleanly
    const rotateRes = await request(app.getHttpServer())
      .post(`/v1/issuers/${orgAId}/wallets`)
      .set("Authorization", `Bearer ${adminJwt}`)
      .send({ address: walletA2 })
      .expect(201);
    const walletA2Id = (rotateRes.body as Envelope<{ wallet: { id: string } }>).data.wallet.id;

    const listRes = await request(app.getHttpServer())
      .get(`/v1/issuers/${orgAId}/wallets`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .expect(200);
    const wallets = (listRes.body as Envelope<Array<{ address: string; status: string }>>).data;
    expect(wallets.find((w) => w.address === walletA1)?.status).toBe("REVOKED");
    expect(wallets.find((w) => w.address === walletA2)?.status).toBe("AUTHORIZED");

    // Revoke walletA2 then re-authorize walletA1 for subsequent tests
    const revokeWalletRes = await request(app.getHttpServer())
      .post(`/v1/issuers/${orgAId}/wallets/${walletA2Id}/revoke`)
      .set("Authorization", `Bearer ${adminJwt}`)
      .expect(200);
    expect(
      (revokeWalletRes.body as Envelope<{ onChainIntents: { revokeWalletCalldata: string } }>).data
        .onChainIntents.revokeWalletCalldata,
    ).toMatch(/^0x[a-f0-9]+$/);

    await request(app.getHttpServer())
      .post(`/v1/issuers/${orgAId}/wallets`)
      .set("Authorization", `Bearer ${adminJwt}`)
      .send({ address: walletA1 })
      .expect(201);

    gateway.authorizeWallet(orgAId, walletA1);
  });

  it("2. Supports CSV/JSON bulk import up to 1,000 rows with row-level error reporting", async () => {
    const csvLearners = [
      "subjectRef,displayName,cohort",
      "HV-CSV-001,Nguyễn Văn Một,K16",
      'HV-CSV-002,"Trần Thị, Hai",K16',
    ].join("\n");

    const learnerImportRes = await request(app.getHttpServer())
      .post("/v1/learners/import")
      .set("Authorization", `Bearer ${opAJwt}`)
      .set("Content-Type", "text/csv")
      .send(csvLearners)
      .expect(201);
    expect((learnerImportRes.body as Envelope<{ importedCount: number }>).data.importedCount).toBe(
      2,
    );

    // Duplicate subjectRef in DB returns detailed rowErrors
    const dupLearnerRes = await request(app.getHttpServer())
      .post("/v1/learners/import")
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({ rows: [{ subjectRef: "HV-CSV-001", displayName: "Trùng mã" }] })
      .expect(400);
    expect((dupLearnerRes.body as ErrorEnvelope).error.details?.rowErrors).toHaveLength(1);

    const batchRes = await request(app.getHttpServer())
      .post("/v1/batches")
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({ courseId: courseAId, title: "Lô import 1.000 dòng CSV" })
      .expect(201);
    const batchId = (batchRes.body as Envelope<{ id: string }>).data.id;

    // Invalid calendar date in batch entry import is rejected at row level
    const badImportRes = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries/import`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({
        rows: [
          {
            subjectRef: "HV-NEW-001",
            displayName: "Lỗi ngày",
            result: "Đạt",
            issuedAt: "2026-02-31T00:00:00Z",
          },
        ],
      })
      .expect(400);
    expect((badImportRes.body as ErrorEnvelope).error.code).toBe("VALIDATION_ERROR");

    // Import 1,000 entries via CSV (creating missing learners automatically)
    const lines = ["subjectRef,displayName,result,issuedAt"];
    for (let i = 1; i <= 1000; i += 1) {
      lines.push(
        `HV-BLK-${String(i).padStart(4, "0")},Học viên Bulk ${i},Xuất sắc,2026-11-25T00:00:00Z`,
      );
    }
    const bulkRes = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries/import`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .set("Content-Type", "text/csv")
      .send(lines.join("\n"))
      .expect(201);

    const bulkData = (
      bulkRes.body as Envelope<{ importedCount: number; createdLearnersCount: number }>
    ).data;
    expect(bulkData.importedCount).toBe(1000);
    expect(bulkData.createdLearnersCount).toBe(1000);
  }, 60000);

  it("3. Executes publish-intent -> chain-submissions -> revoke-intent -> RPC verification, plus failure & retry flows", async () => {
    gateway.setScenario("success");
    gateway.authorizeWallet(orgAId, walletA1);

    const batchRes = await request(app.getHttpServer())
      .post("/v1/batches")
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({ courseId: courseAId, title: "Lô on-chain E2E" })
      .expect(201);
    const batchId = (batchRes.body as Envelope<{ id: string }>).data.id;

    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/entries/import`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({
        rows: [
          {
            subjectRef: "HV-OC-001",
            displayName: "Nguyễn Minh Tuấn",
            result: "9.5 / 10",
            issuedAt: "2026-11-25T00:00:00Z",
          },
        ],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/validate`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/approve`)
      .set("Authorization", `Bearer ${apprAJwt}`)
      .expect(200);
    const freezeRes = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/freeze`)
      .set("Authorization", `Bearer ${apprAJwt}`)
      .expect(200);
    const credentialId = (freezeRes.body as Envelope<{ entries: Array<{ credentialId: string }> }>)
      .data.entries[0].credentialId;

    // 3a. Unauthorized wallet on-chain blocks publish-intent
    gateway.setScenario("unauthorized-wallet");
    const unauthRes = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/publish-intent`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .set("Idempotency-Key", "idem_pub_unauth")
      .expect(403);
    expect((unauthRes.body as ErrorEnvelope).error.code).toBe("WALLET_NOT_AUTHORIZED");

    gateway.setScenario("success");

    // 3b. Create publish-intent (202)
    const intentRes = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/publish-intent`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .set("Idempotency-Key", "idem_pub_intent_1")
      .expect(202);
    const intent = (
      intentRes.body as Envelope<{
        transactionId: string;
        calldata: string;
        status: string;
      }>
    ).data;
    expect(intent.status).toBe("AWAITING_SIGNATURE");
    expect(intent.calldata).toMatch(/^0x[a-f0-9]+$/);

    // 3c. User rejects wallet signature -> tx FAILED, batch stays FROZEN (retryable)
    const rejRes = await request(app.getHttpServer())
      .post("/v1/chain-submissions")
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({
        transactionId: intent.transactionId,
        chainId: 31337,
        registryAddress: registryAddr,
        rejected: true,
      })
      .expect(200);
    expect((rejRes.body as Envelope<{ status: string }>).data.status).toBe("FAILED");

    // 3d. Retry publish-intent & submit a reverted tx -> 409 RECEIPT_NOT_CONFIRMED, batch FAILED, cred still PREPARED
    const retryIntent1 = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/publish-intent`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .set("Idempotency-Key", "idem_pub_intent_2")
      .expect(202);
    const txId2 = (retryIntent1.body as Envelope<{ transactionId: string }>).data.transactionId;

    gateway.setScenario("revert");
    const revertHash = `0x${randomBytes(32).toString("hex")}`;
    const revSub = await request(app.getHttpServer())
      .post("/v1/chain-submissions")
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({
        transactionId: txId2,
        txHash: revertHash,
        chainId: 31337,
        registryAddress: registryAddr,
      })
      .expect(409);
    expect((revSub.body as ErrorEnvelope).error.code).toBe("RECEIPT_NOT_CONFIRMED");

    const failedBatch = await request(app.getHttpServer())
      .get(`/v1/batches/${batchId}`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .expect(200);
    expect((failedBatch.body as Envelope<{ status: string }>).data.status).toBe("FAILED");
    const credBeforeConfirm = await prisma.credential.findUniqueOrThrow({
      where: { id: credentialId },
    });
    expect(credBeforeConfirm.status).toBe("PREPARED");

    // 3e. Retry after FAILED with wrong chainId -> 409 CHAIN_MISMATCH
    gateway.setScenario("success");
    const retryIntent2 = await request(app.getHttpServer())
      .post(`/v1/batches/${batchId}/publish-intent`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .set("Idempotency-Key", "idem_pub_intent_3")
      .expect(202);
    const txId3 = (retryIntent2.body as Envelope<{ transactionId: string }>).data.transactionId;

    const mismatchRes = await request(app.getHttpServer())
      .post("/v1/chain-submissions")
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({
        transactionId: txId3,
        txHash: `0x${randomBytes(32).toString("hex")}`,
        chainId: 11155111,
        registryAddress: registryAddr,
      })
      .expect(409);
    expect((mismatchRes.body as ErrorEnvelope).error.code).toBe("CHAIN_MISMATCH");

    // 3f. Valid tx submission with duplicate-event scenario -> CONFIRMED & ChainEvent deduplicated
    gateway.setScenario("duplicate-event");
    const validPubHash = `0x${randomBytes(32).toString("hex")}`;
    const confirmRes = await request(app.getHttpServer())
      .post("/v1/chain-submissions")
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({
        transactionId: txId3,
        txHash: validPubHash,
        chainId: 31337,
        registryAddress: registryAddr,
      })
      .expect(200);
    expect((confirmRes.body as Envelope<{ status: string }>).data.status).toBe("CONFIRMED");

    const eventCount = await prisma.chainEvent.count({ where: { txHash: validPubHash } });
    expect(eventCount).toBe(1);

    gateway.setScenario("success");

    // 3g. Verify credential package checks on-chain anchor PASS
    const pkgRes = await request(app.getHttpServer())
      .get(`/v1/credentials/${credentialId}/package`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .expect(200);
    const pkg = (pkgRes.body as Envelope<Record<string, unknown>>).data;

    const verifyValid = await request(app.getHttpServer())
      .post("/v1/verifications")
      .send({ package: pkg })
      .expect(200);
    const verifyValidData = (
      verifyValid.body as Envelope<{
        result: string;
        checks: Array<{ key: string; status: string }>;
      }>
    ).data;
    expect(verifyValidData.result).toBe("VALID");
    expect(verifyValidData.checks.find((c) => c.key === "on_chain_anchor")?.status).toBe("PASS");

    // 3h. RPC unavailable returns INDETERMINATE
    gateway.setScenario("rpc-unavailable");
    const verifyIndet = await request(app.getHttpServer())
      .post("/v1/verifications")
      .send({ package: pkg })
      .expect(200);
    expect((verifyIndet.body as Envelope<{ result: string }>).data.result).toBe("INDETERMINATE");

    // 3i. Revoke-intent -> chain-submissions -> REVOKED
    gateway.setScenario("success");
    const revokeIntentRes = await request(app.getHttpServer())
      .post(`/v1/credentials/${credentialId}/revoke-intent`)
      .set("Authorization", `Bearer ${opAJwt}`)
      .set("Idempotency-Key", "idem_rev_intent_1")
      .send({ reason: "Thu hồi on-chain E2E" })
      .expect(202);
    const revTxId = (revokeIntentRes.body as Envelope<{ transactionId: string }>).data
      .transactionId;

    const revSubmitRes = await request(app.getHttpServer())
      .post("/v1/chain-submissions")
      .set("Authorization", `Bearer ${opAJwt}`)
      .send({
        transactionId: revTxId,
        txHash: `0x${randomBytes(32).toString("hex")}`,
        chainId: 31337,
        registryAddress: registryAddr,
      })
      .expect(200);
    expect((revSubmitRes.body as Envelope<{ status: string }>).data.status).toBe("CONFIRMED");

    const verifyRevoked = await request(app.getHttpServer())
      .post("/v1/verifications")
      .send({ package: pkg })
      .expect(200);
    expect((verifyRevoked.body as Envelope<{ result: string }>).data.result).toBe("REVOKED");
  });
});

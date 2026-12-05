import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  MockBlockchainGateway,
  type BlockchainGateway,
  type BlockchainStateReader,
} from "@certchain/blockchain";
import {
  parseTrustConfig,
  verifyCredentialPackage,
  type TrustConfig,
  type TrustedChainConfig,
} from "../index";

const FIXTURES_DIR = path.resolve(__dirname, "..", "..", "fixtures");
const REGISTRY_ADDRESS = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const CHAIN_ID = 31337;

function readFixtureJson<T = unknown>(name: string): T {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8")) as T;
}

function readFixtureRaw(name: string): string {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8");
}

function createTrustConfig(): TrustConfig {
  return parseTrustConfig({
    trustedChains: [
      {
        chainId: CHAIN_ID,
        registryAddress: REGISTRY_ADDRESS,
        rpcUrl: "http://127.0.0.1:8545",
        label: "Anvil Local",
      },
    ],
  });
}

function seedValidGateway(pkg: {
  anchor: { issuerId: string; batchId: string };
  proof: { root: string };
}): MockBlockchainGateway {
  const gateway = new MockBlockchainGateway();
  gateway.seedBatch(pkg.anchor.batchId, {
    issuerId: pkg.anchor.issuerId,
    merkleRoot: pkg.proof.root,
    publishedBy: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    publishedAt: 1796000000,
  });
  return gateway;
}

test("1. Valid package without PDF passes 10 checks and skips PDF check", async () => {
  const pkg = readFixtureJson<{
    anchor: { issuerId: string; batchId: string };
    proof: { root: string };
  }>("valid-package.json");
  const gateway = seedValidGateway(pkg);

  const report = await verifyCredentialPackage({
    packageInput: readFixtureRaw("valid-package.json"),
    trustConfig: createTrustConfig(),
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => gateway,
  });

  assert.equal(report.status, "VALID");
  assert.equal(report.verdictGroup, "VALID");
  assert.equal(report.checks.length, 11);
  assert.equal(report.checks.find((c) => c.key === "pdf_sha256")?.status, "SKIPPED");
  assert.equal(
    report.checks.filter((c) => c.key !== "pdf_sha256").every((c) => c.status === "PASS"),
    true,
  );
});

test("2. Valid package with matching PDF passes all 11 checks", async () => {
  const pkg = readFixtureJson<{
    anchor: { issuerId: string; batchId: string };
    proof: { root: string };
  }>("valid-package.json");
  const pdfBytes = fs.readFileSync(path.join(FIXTURES_DIR, "valid-sample.pdf"));
  const gateway = seedValidGateway(pkg);

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    pdfBytes,
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => gateway,
  });

  assert.equal(report.status, "VALID");
  assert.equal(report.checks.every((c) => c.status === "PASS"), true);
});

test("3. Reordered JSON keys and Unicode NFD Vietnamese name verify identically (JCS + NFC)", async () => {
  const validPkg = readFixtureJson<{
    anchor: { issuerId: string; batchId: string };
    proof: { root: string };
  }>("valid-package.json");
  const gateway = seedValidGateway(validPkg);

  const reorderedReport = await verifyCredentialPackage({
    packageInput: readFixtureRaw("reordered-keys-package.json"),
    trustConfig: createTrustConfig(),
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => gateway,
  });
  assert.equal(reorderedReport.status, "VALID");

  const nfdReport = await verifyCredentialPackage({
    packageInput: readFixtureRaw("nfd-vietnamese-package.json"),
    trustConfig: createTrustConfig(),
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => gateway,
  });
  assert.equal(nfdReport.status, "VALID");
  assert.equal(nfdReport.credential?.holder, "Nguyễn Thị Minh Hương");
});

test("4. Tampered PDF bytes fail pdf_sha256 check and return INVALID", async () => {
  const pkg = readFixtureJson<{
    anchor: { issuerId: string; batchId: string };
    proof: { root: string };
  }>("valid-package.json");
  const tamperedPdf = fs.readFileSync(path.join(FIXTURES_DIR, "tampered-sample.pdf"));
  const gateway = seedValidGateway(pkg);

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    pdfBytes: tamperedPdf,
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => gateway,
  });

  assert.equal(report.status, "INVALID");
  assert.equal(report.verdictGroup, "INVALID");
  assert.equal(report.checks.find((c) => c.key === "pdf_sha256")?.status, "FAIL");
});

test("5. Tampered payload fails leaf_recomputation and returns INVALID", async () => {
  const pkg = readFixtureJson<{
    anchor: { issuerId: string; batchId: string };
    proof: { root: string };
  }>("tampered-payload-package.json");
  const gateway = seedValidGateway(pkg);

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => gateway,
  });

  assert.equal(report.status, "INVALID");
  assert.equal(report.checks.find((c) => c.key === "leaf_recomputation")?.status, "FAIL");
});

test("6. Wrong Merkle proof returns INVALID", async () => {
  const pkg = readFixtureJson<{
    anchor: { issuerId: string; batchId: string };
    proof: { root: string };
  }>("wrong-proof-package.json");
  const gateway = seedValidGateway(pkg);

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => gateway,
  });

  assert.equal(report.status, "INVALID");
  assert.equal(report.checks.find((c) => c.key === "merkle_proof")?.status, "FAIL");
});

test("7. Wrong batch / missing on-chain batch returns INVALID", async () => {
  const pkg = readFixtureJson("wrong-batch-package.json");
  const gateway = new MockBlockchainGateway();

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => gateway,
  });

  assert.equal(report.status, "INVALID");
  assert.equal(report.checks.find((c) => c.key === "on_chain_root")?.status, "FAIL");
});

test("8. Revoked credential on-chain returns REVOKED", async () => {
  const pkg = readFixtureJson<{
    anchor: { issuerId: string; batchId: string };
    proof: { root: string; leaf: string };
  }>("valid-package.json");
  const gateway = seedValidGateway(pkg);
  gateway.seedRevocation(pkg.anchor.batchId, pkg.proof.leaf, 1796100000);

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => gateway,
  });

  assert.equal(report.status, "REVOKED");
  assert.equal(report.verdictGroup, "INVALID");
  assert.equal(report.checks.find((c) => c.key === "revocation")?.status, "FAIL");
  assert.ok(report.anchor?.revokedAt);
});

test("9. Expired credential returns EXPIRED", async () => {
  const pkg = readFixtureJson<{
    anchor: { issuerId: string; batchId: string };
    proof: { root: string };
  }>("expired-package.json");
  const gateway = seedValidGateway(pkg);

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => gateway,
  });

  assert.equal(report.status, "EXPIRED");
  assert.equal(report.verdictGroup, "INVALID");
  assert.equal(report.checks.find((c) => c.key === "expiry")?.status, "FAIL");
});

test("10. Untrusted chainId or registry returns INVALID and skips RPC", async () => {
  const pkg = readFixtureJson("untrusted-chain-package.json");
  let gatewayCalled = false;
  const gatewayFactory = () => {
    gatewayCalled = true;
    return new MockBlockchainGateway();
  };

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    gatewayFactory,
  });

  assert.equal(report.status, "INVALID");
  assert.equal(gatewayCalled, false);
  assert.equal(report.checks.find((c) => c.key === "trusted_config")?.status, "FAIL");
  assert.equal(report.checks.find((c) => c.key === "on_chain_root")?.status, "SKIPPED");
});

test("11. RPC timeout or unavailable returns INCOMPLETE and never turns into VALID", async () => {
  const pkg = readFixtureJson("valid-package.json");
  const timeoutGateway = new MockBlockchainGateway();
  timeoutGateway.setScenario("timeout");

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => timeoutGateway,
  });

  assert.equal(report.status, "INCOMPLETE");
  assert.equal(report.verdictGroup, "INCOMPLETE");
  assert.equal(report.checks.find((c) => c.key === "on_chain_root")?.status, "UNAVAILABLE");
  assert.equal(report.checks.find((c) => c.key === "revocation")?.status, "UNAVAILABLE");
});

test("12. RPC returning wrong chainId (CHAIN_MISMATCH) returns INVALID", async () => {
  const pkg = readFixtureJson("valid-package.json");
  const mismatchGateway: BlockchainGateway = {
    mode: "EVM",
    isAuthorizedWallet: async () => false,
    getAuthorizedWallet: async () => null,
    getOnChainBatch: async () => {
      throw new Error("CHAIN_MISMATCH: RPC chainId=1 does not match expected 31337");
    },
    isLeafRevoked: async () => {
      throw new Error("CHAIN_MISMATCH: RPC chainId=1 does not match expected 31337");
    },
    verifyTransactionSubmission: async () => ({
      status: "FAILED",
      blockNumber: null,
      confirmedAt: null,
      events: [],
    }),
  };

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    gatewayFactory: (_chain: TrustedChainConfig) => mismatchGateway,
  });

  assert.equal(report.status, "INVALID");
  assert.equal(report.checks.find((c) => c.key === "on_chain_root")?.status, "FAIL");
});

test("13. Invalid JSON syntax or payload > 64KB fails cleanly", async () => {
  const badSyntax = await verifyCredentialPackage({
    packageInput: "{invalid-json",
    trustConfig: createTrustConfig(),
  });
  assert.equal(badSyntax.status, "INVALID");
  assert.equal(badSyntax.checks.find((c) => c.key === "json_structure")?.status, "FAIL");

  const oversized = await verifyCredentialPackage({
    packageInput: "x".repeat(70 * 1024),
    trustConfig: createTrustConfig(),
  });
  assert.equal(oversized.status, "INVALID");
  assert.equal(oversized.checks.find((c) => c.key === "schema_limits")?.status, "FAIL");
});

test("14. Works with a minimal BlockchainStateReader (ISP) without wallet or tx methods", async () => {
  const pkg = readFixtureJson<{
    anchor: { issuerId: string; batchId: string };
    proof: { root: string };
  }>("valid-package.json");

  const minimalStateReader: BlockchainStateReader = {
    mode: "MOCK",
    getOnChainBatch: async (_chainId, _registry, batchId) => ({
      exists: true,
      batchId,
      issuerId: pkg.anchor.issuerId,
      merkleRoot: pkg.proof.root,
      publishedBy: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
      publishedAt: 1796000000,
    }),
    isLeafRevoked: async () => ({
      revoked: false,
      revokedAt: 0,
    }),
  };

  const report = await verifyCredentialPackage({
    packageInput: pkg,
    trustConfig: createTrustConfig(),
    now: new Date("2026-12-10T00:00:00Z"),
    gatewayFactory: () => minimalStateReader,
  });

  assert.equal(report.status, "VALID");
  assert.equal(report.verdictGroup, "VALID");
});

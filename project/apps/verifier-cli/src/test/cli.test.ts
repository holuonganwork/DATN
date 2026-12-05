import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { MockBlockchainGateway } from "@certchain/blockchain";
import type { VerificationResult } from "@certchain/verifier-sdk";
import { exitCodeForStatus, runCli } from "../cli";

const FIXTURES_DIR = path.resolve(
  __dirname,
  "..",
  "..",
  "..",
  "..",
  "packages",
  "verifier-sdk",
  "fixtures",
);
const REGISTRY_ADDRESS = "0x5fbdb2315678afecb367f032d93f642f64180aa3";

function createIoCapture() {
  let out = "";
  let err = "";
  return {
    stdout: (text: string) => {
      out += text;
    },
    stderr: (text: string) => {
      err += text;
    },
    readOut: () => out,
    readErr: () => err,
  };
}

test("CLI returns exit 0 and JSON output for valid package + matching PDF", async () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(FIXTURES_DIR, "valid-package.json"), "utf8"),
  ) as { anchor: { issuerId: string; batchId: string }; proof: { root: string } };

  const gateway = new MockBlockchainGateway();
  gateway.seedBatch(pkg.anchor.batchId, {
    issuerId: pkg.anchor.issuerId,
    merkleRoot: pkg.proof.root,
    publishedBy: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    publishedAt: 1796000000,
  });

  const capture = createIoCapture();
  const code = await runCli(
    [
      "--package",
      path.join(FIXTURES_DIR, "valid-package.json"),
      "--pdf",
      path.join(FIXTURES_DIR, "valid-sample.pdf"),
      "--trust-config",
      path.join(FIXTURES_DIR, "trust-config.example.json"),
      "--json",
    ],
    { stdout: capture.stdout, stderr: capture.stderr, gatewayFactory: () => gateway },
  );

  assert.equal(code, 0);
  const parsed = JSON.parse(capture.readOut()) as VerificationResult;
  assert.equal(parsed.status, "VALID");
  assert.equal(parsed.checks.length, 11);
  assert.equal(parsed.checks.every((c) => c.status === "PASS"), true);
});

test("CLI supports inline --rpc --chain-id --registry flags and tampered PDF returns exit 1", async () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(FIXTURES_DIR, "valid-package.json"), "utf8"),
  ) as { anchor: { issuerId: string; batchId: string }; proof: { root: string } };

  const gateway = new MockBlockchainGateway();
  gateway.seedBatch(pkg.anchor.batchId, {
    issuerId: pkg.anchor.issuerId,
    merkleRoot: pkg.proof.root,
    publishedBy: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    publishedAt: 1796000000,
  });

  const capture = createIoCapture();
  const code = await runCli(
    [
      "-p",
      path.join(FIXTURES_DIR, "valid-package.json"),
      "--pdf",
      path.join(FIXTURES_DIR, "tampered-sample.pdf"),
      "--rpc",
      "http://127.0.0.1:8545",
      "--chain-id",
      "31337",
      "--registry",
      REGISTRY_ADDRESS,
    ],
    { stdout: capture.stdout, stderr: capture.stderr, gatewayFactory: () => gateway },
  );

  assert.equal(code, 1);
  assert.match(capture.readOut(), /Verdict : INVALID/);
  assert.match(capture.readOut(), /pdf/i);
});

test("CLI returns exit 2 (INCOMPLETE) when RPC is unreachable", async () => {
  const timeoutGateway = new MockBlockchainGateway();
  timeoutGateway.setScenario("rpc-unavailable");

  const capture = createIoCapture();
  const code = await runCli(
    [
      "--package",
      path.join(FIXTURES_DIR, "valid-package.json"),
      "--trust-config",
      path.join(FIXTURES_DIR, "trust-config.example.json"),
      "--json",
    ],
    { stdout: capture.stdout, stderr: capture.stderr, gatewayFactory: () => timeoutGateway },
  );

  assert.equal(code, 2);
  const parsed = JSON.parse(capture.readOut()) as VerificationResult;
  assert.equal(parsed.status, "INCOMPLETE");
  assert.equal(exitCodeForStatus("REVOKED"), 1);
  assert.equal(exitCodeForStatus("EXPIRED"), 1);
});

test("CLI returns exit 3 on missing required arguments", async () => {
  const capture = createIoCapture();
  const code = await runCli(["--json"], { stdout: capture.stdout, stderr: capture.stderr });
  assert.equal(code, 3);
  assert.match(capture.readErr(), /--package/);
});

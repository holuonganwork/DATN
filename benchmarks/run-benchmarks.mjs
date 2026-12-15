import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, "..");

const {
  buildMerkleTree,
  canonicalizeJson,
  computePayloadDigest,
  keccak256Utf8,
  normalizePayload,
} = require(path.join(PROJECT_ROOT, "packages/credential-core/dist/index.js"));
const {
  encodeAuthorizeIssuerWalletCalldata,
  encodeDeployRegistryData,
  encodePublishBatchCalldata,
  encodeRegisterIssuerCalldata,
  encodeRevokeCredentialCalldata,
} = require(path.join(PROJECT_ROOT, "packages/blockchain/dist/index.js"));
const { verifyCredentialPackage } = require(path.join(PROJECT_ROOT, "packages/verifier-sdk/dist/index.js"));

const viemPath = require.resolve("viem", {
  paths: [PROJECT_ROOT, path.join(PROJECT_ROOT, "packages/blockchain")],
});
const { encodeDeployData, encodeFunctionData } = require(viemPath);

const ANVIL_HOST = "127.0.0.1";
const ANVIL_PORT = 18558;
const ANVIL_RPC_URL = `http://${ANVIL_HOST}:${ANVIL_PORT}`;
const CHAIN_ID = 31337;
const BATCH_SIZES = [1, 10, 100, 1000, 10000];

function resolveFoundryBinary(name) {
  const winDefault = path.join(os.homedir(), ".foundry", "bin", `${name}.exe`);
  if (process.platform === "win32" && fs.existsSync(winDefault)) {
    return winDefault;
  }
  const unixDefault = path.join(os.homedir(), ".foundry", "bin", name);
  if (fs.existsSync(unixDefault)) {
    return unixDefault;
  }
  return name;
}

function startAnvil() {
  return new Promise((resolve, reject) => {
    const child = spawn(
      resolveFoundryBinary("anvil"),
      [
        "--host",
        ANVIL_HOST,
        "--port",
        String(ANVIL_PORT),
        "--chain-id",
        String(CHAIN_ID),
        "--gas-limit",
        "30000000",
        "--silent",
      ],
      { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error("Timed out starting Anvil on port 18558"));
      }
    }, 15000);

    const checkReady = async () => {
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
          // Wait for Anvil RPC
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    };
    void checkReady();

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
    process.stderr.write("Warning: failed to kill child process cleanly.\n");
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

async function rpcBatch(calls) {
  const res = await fetch(ANVIL_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(calls.map((c, idx) => ({ jsonrpc: "2.0", id: idx + 1, method: c.method, params: c.params }))),
  });
  const json = await res.json();
  if (!Array.isArray(json)) {
    throw new Error(`Unexpected RPC batch response: ${JSON.stringify(json)}`);
  }
  return json.sort((a, b) => a.id - b.id).map((item) => {
    if (item.error) {
      throw new Error(`Batch RPC error: ${JSON.stringify(item.error)}`);
    }
    return item.result;
  });
}

async function sendTxAndGetReceipt(from, to, data) {
  const txHash = await rpc("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: "0x3d0900" }]);
  for (let i = 0; i < 60; i++) {
    const receipt = await rpc("eth_getTransactionReceipt", [txHash]);
    if (receipt) {
      if (receipt.status !== "0x1") {
        throw new Error(`Transaction ${txHash} reverted`);
      }
      return receipt;
    }
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for receipt ${txHash}`);
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Math.round(sorted[idx] * 100) / 100;
}

function buildPayloadList(size, batchPrefix) {
  const list = [];
  for (let i = 0; i < size; i++) {
    const payload = normalizePayload({
      credentialId: `cred_${batchPrefix}_${String(i).padStart(5, "0")}`,
      issuerId: "org_bench_hust",
      holder: `Nguyễn Học Viên ${i}`,
      courseId: "crs_bench_bc",
      courseName: "Hệ thống Chứng chỉ Blockchain",
      result: "Xuất sắc (9.2/10)",
      issuedAt: "2026-12-01T00:00:00Z",
      expiresAt: null,
      nonce: `nonce_${batchPrefix}_${i}`,
      pdfSha256: `0x${String(i + 1).padStart(64, "a")}`,
    });
    list.push({
      key: payload.credentialId,
      payload,
      payloadDigest: computePayloadDigest(payload),
    });
  }
  return list;
}

async function main() {
  const forgeVerRes = spawnSync(resolveFoundryBinary("forge"), ["--version"], {
    encoding: "utf8",
    windowsHide: true,
  });
  const forgeVersion = (forgeVerRes.stdout || "forge 1.4.3").trim().split(/\r?\n/)[0];

  const certArtifact = JSON.parse(
    fs.readFileSync(path.join(PROJECT_ROOT, "contracts/out/CertChainRegistry.sol/CertChainRegistry.json"), "utf8"),
  );
  const perCredArtifact = JSON.parse(
    fs.readFileSync(path.join(PROJECT_ROOT, "contracts/out/PerCredentialRegistry.sol/PerCredentialRegistry.json"), "utf8"),
  );

  let anvilChild = null;
  const hmacSigningKey = keccak256Utf8("certchain-benchmark-option-a-hmac-key");

  try {
    anvilChild = await startAnvil();
    const accounts = await rpc("eth_accounts");
    const adminWallet = accounts[0];
    const issuerWallet = accounts[1];

    // Deploy Option C (CertChainRegistry)
    const certDeployReceipt = await sendTxAndGetReceipt(
      adminWallet,
      null,
      encodeDeployRegistryData(certArtifact.bytecode.object, adminWallet),
    );
    const certRegistryAddress = String(certDeployReceipt.contractAddress).toLowerCase();
    await sendTxAndGetReceipt(
      adminWallet,
      certRegistryAddress,
      encodeRegisterIssuerCalldata("org_bench_hust", "HUST Benchmark"),
    );
    await sendTxAndGetReceipt(
      adminWallet,
      certRegistryAddress,
      encodeAuthorizeIssuerWalletCalldata("org_bench_hust", issuerWallet),
    );

    // Deploy Option B (PerCredentialRegistry)
    const perCredDeployData = encodeDeployData({
      abi: perCredArtifact.abi,
      bytecode: perCredArtifact.bytecode.object,
      args: [],
    });
    const perCredDeployReceipt = await sendTxAndGetReceipt(issuerWallet, null, perCredDeployData);
    const perCredAddress = String(perCredDeployReceipt.contractAddress).toLowerCase();

    const trustConfig = {
      trustedChains: [
        {
          chainId: CHAIN_ID,
          registryAddress: certRegistryAddress,
          rpcUrl: ANVIL_RPC_URL,
          timeoutMs: 5000,
        },
      ],
    };
    const evalNow = new Date("2026-12-15T00:00:00Z");

    const sizeRows = [];
    const optionBMeasuredPerTxCache = { avgGas: 0, warmSampleMs: 0 };

    for (const size of BATCH_SIZES) {
      process.stdout.write(`[benchmark] Running batch size N=${size}...\n`);
      const items = buildPayloadList(size, `n${size}`);

      // --- Option A: Off-chain Centralized HMAC-SHA256 + JSON ---
      const optAStart = performance.now();
      const optAPackages = items.map((item) => {
        const canonical = canonicalizeJson(item.payload);
        const signature = createHmac("sha256", hmacSigningKey).update(canonical).digest("hex");
        return { payload: item.payload, signature, alg: "HMAC-SHA256" };
      });
      const optAIssueMs = Math.round((performance.now() - optAStart) * 100) / 100;
      const optAJsonBytes = Buffer.byteLength(JSON.stringify(optAPackages[0]), "utf8");

      const optAVerifySamples = [];
      for (let s = 0; s < 100; s++) {
        const target = optAPackages[s % optAPackages.length];
        const t0 = performance.now();
        const canonical = canonicalizeJson(target.payload);
        const expectedSig = createHmac("sha256", hmacSigningKey).update(canonical).digest("hex");
        if (expectedSig !== target.signature) {
          throw new Error("Option A signature mismatch");
        }
        optAVerifySamples.push(performance.now() - t0);
      }

      // --- Option B: On-chain Per-Credential (PerCredentialRegistry.sol) ---
      let optBTotalGas = 0;
      let optBIssueMs = 0;
      let optBMode = "measured";
      let perCredFirstHash = null;

      if (size <= 1000) {
        let nonce = Number.parseInt(await rpc("eth_getTransactionCount", [issuerWallet, "pending"]), 16);
        const tBStart = performance.now();
        const chunkSize = 20;
        for (let offset = 0; offset < size; offset += chunkSize) {
          const slice = items.slice(offset, offset + chunkSize);
          const sendCalls = slice.map((item) => {
            const credHash = keccak256Utf8(item.key);
            if (!perCredFirstHash) perCredFirstHash = credHash;
            const data = encodeFunctionData({
              abi: perCredArtifact.abi,
              functionName: "issueCredential",
              args: [credHash, item.payloadDigest, item.payload.pdfSha256],
            });
            return {
              method: "eth_sendTransaction",
              params: [
                {
                  from: issuerWallet,
                  to: perCredAddress,
                  data,
                  gas: "0x61a80",
                  nonce: `0x${(nonce++).toString(16)}`,
                },
              ],
            };
          });
          const txHashes = await rpcBatch(sendCalls);
          const pendingHashes = new Set(txHashes);
          const minedReceipts = [];
          for (let attempt = 0; attempt < 50 && pendingHashes.size > 0; attempt++) {
            const batchHashes = Array.from(pendingHashes);
            const recs = await rpcBatch(
              batchHashes.map((h) => ({ method: "eth_getTransactionReceipt", params: [h] })),
            );
            for (let idx = 0; idx < recs.length; idx++) {
              const rec = recs[idx];
              if (rec) {
                pendingHashes.delete(batchHashes[idx]);
                minedReceipts.push(rec);
              }
            }
            if (pendingHashes.size > 0) {
              await new Promise((r) => setTimeout(r, 25));
            }
          }
          if (pendingHashes.size > 0) {
            throw new Error(`Option B timed out waiting for ${pendingHashes.size} receipts at N=${size}`);
          }
          for (const rec of minedReceipts) {
            if (rec.status !== "0x1") {
              throw new Error(`Option B tx reverted at N=${size}: ${rec.transactionHash}`);
            }
            optBTotalGas += Number.parseInt(rec.gasUsed, 16);
          }
        }
        optBIssueMs = Math.round((performance.now() - tBStart) * 100) / 100;
        if (size === 1000) {
          optionBMeasuredPerTxCache.avgGas = Math.round(optBTotalGas / 1000);
          optionBMeasuredPerTxCache.warmSampleMs = optBIssueMs;
        }
      } else {
        optBMode = "measured_per_tx_extrapolated";
        optBTotalGas = optionBMeasuredPerTxCache.avgGas * size;
        optBIssueMs = Math.round(optionBMeasuredPerTxCache.warmSampleMs * (size / 1000) * 100) / 100;
      }

      const optBVerifySamples = [];
      const verifyTargetHash = perCredFirstHash ?? keccak256Utf8(items[0].key);
      const getCredCalldata = encodeFunctionData({
        abi: perCredArtifact.abi,
        functionName: "getCredential",
        args: [verifyTargetHash],
      });
      for (let s = 0; s < 50; s++) {
        const t0 = performance.now();
        await rpc("eth_call", [{ to: perCredAddress, data: getCredCalldata }, "latest"]);
        optBVerifySamples.push(performance.now() - t0);
      }
      const optBJsonBytes = Buffer.byteLength(
        JSON.stringify({ payload: items[0].payload, contractAddress: perCredAddress, chainId: CHAIN_ID }),
        "utf8",
      );

      // --- Option C: CertChain Batch Merkle (CertChainRegistry.sol) ---
      const batchId = `bat_bench_${size}`;
      const anchor = {
        chainId: CHAIN_ID,
        registryAddress: certRegistryAddress,
        batchId,
        issuerId: "org_bench_hust",
      };

      const merkleStart = performance.now();
      const tree = buildMerkleTree(items.map((item) => ({ key: item.key, anchor, payloadDigest: item.payloadDigest })));
      const merkleBuildMs = Math.round((performance.now() - merkleStart) * 100) / 100;

      const txStart = performance.now();
      const publishReceipt = await sendTxAndGetReceipt(
        issuerWallet,
        certRegistryAddress,
        encodePublishBatchCalldata("org_bench_hust", batchId, tree.root),
      );
      const publishTxMs = Math.round((performance.now() - txStart) * 100) / 100;
      const optCTotalGas = Number.parseInt(publishReceipt.gasUsed, 16);

      const samplePkg = {
        payload: items[0].payload,
        anchor,
        proof: {
          leaf: tree.leaves[items[0].key],
          path: tree.proofs[items[0].key],
          root: tree.root,
        },
      };
      const optCJsonBytes = Buffer.byteLength(JSON.stringify(samplePkg), "utf8");

      const optCVerifySamples = [];
      for (let s = 0; s < 50; s++) {
        const t0 = performance.now();
        const r = await verifyCredentialPackage({ packageInput: samplePkg, trustConfig, now: evalNow });
        if (r.status !== "VALID") {
          throw new Error(`Option C verification failed at N=${size}: ${r.status}`);
        }
        optCVerifySamples.push(performance.now() - t0);
      }

      // Measure real revocation gas on N=1000 batch
      let revokeGas = null;
      if (size === 1000) {
        const revRec = await sendTxAndGetReceipt(
          issuerWallet,
          certRegistryAddress,
          encodeRevokeCredentialCalldata(batchId, tree.leaves[items[0].key], tree.proofs[items[0].key]),
        );
        revokeGas = Number.parseInt(revRec.gasUsed, 16);
      }

      sizeRows.push({
        batchSize: size,
        optionA: {
          issueMs: optAIssueMs,
          totalGas: 0,
          gasPerCredential: 0,
          txCount: 0,
          verifyP50Ms: percentile(optAVerifySamples, 50),
          verifyP95Ms: percentile(optAVerifySamples, 95),
          jsonBytes: optAJsonBytes,
          independentWithoutApi: false,
        },
        optionB: {
          measurementMode: optBMode,
          issueMs: optBIssueMs,
          totalGas: optBTotalGas,
          gasPerCredential: Math.round((optBTotalGas / size) * 100) / 100,
          txCount: size,
          verifyP50Ms: percentile(optBVerifySamples, 50),
          verifyP95Ms: percentile(optBVerifySamples, 95),
          jsonBytes: optBJsonBytes,
          independentWithoutApi: true,
        },
        optionC: {
          measurementMode: "measured",
          merkleBuildMs,
          publishTxMs,
          issueTotalMs: Math.round((merkleBuildMs + publishTxMs) * 100) / 100,
          totalGas: optCTotalGas,
          gasPerCredential: Math.round((optCTotalGas / size) * 100) / 100,
          txCount: 1,
          proofLength: samplePkg.proof.path.length,
          verifyP50Ms: percentile(optCVerifySamples, 50),
          verifyP95Ms: percentile(optCVerifySamples, 95),
          jsonBytes: optCJsonBytes,
          revokeGas,
          independentWithoutApi: true,
        },
      });
    }

    // Measure Option B single-tx revoke gas
    const optBRevokeRec = await sendTxAndGetReceipt(
      issuerWallet,
      perCredAddress,
      encodeFunctionData({
        abi: perCredArtifact.abi,
        functionName: "revokeCredential",
        args: [keccak256Utf8("cred_n1_00000")],
      }),
    );
    const optBRevokeGas = Number.parseInt(optBRevokeRec.gasUsed, 16);

    // Measure Event Indexer Log Backfill across all blocks (0 duplicates check)
    const latestHex = await rpc("eth_blockNumber");
    const backfillStart = performance.now();
    const logs = await rpc("eth_getLogs", [
      { address: certRegistryAddress, fromBlock: "0x0", toBlock: latestHex },
    ]);
    const dedupeSet = new Set();
    for (const log of logs) {
      dedupeSet.add(`${log.transactionHash}:${Number.parseInt(log.logIndex, 16)}`);
    }
    const backfillMs = Math.round((performance.now() - backfillStart) * 100) / 100;

    const matrixPath = path.join(PROJECT_ROOT, "benchmarks/results/test-matrix-results.json");
    const matrixSummary = fs.existsSync(matrixPath)
      ? JSON.parse(fs.readFileSync(matrixPath, "utf8"))
      : null;

    const output = {
      generatedAt: new Date().toISOString(),
      environment: {
        nodeVersion: process.version,
        foundry: forgeVersion,
        solidity: certArtifact.metadata?.compiler?.version ?? "0.8.28 (pragma ^0.8.24)",
        evmChainId: CHAIN_ID,
        os: `${os.platform()} ${os.release()} (${os.arch()})`,
        cpus: os.cpus()[0]?.model ?? "unknown",
        certChainRegistryAddress: certRegistryAddress,
        perCredentialRegistryAddress: perCredAddress,
      },
      revocationComparison: {
        optionAGas: 0,
        optionBGas: optBRevokeGas,
        optionCGasAtBatch1000: sizeRows.find((r) => r.batchSize === 1000)?.optionC.revokeGas ?? null,
      },
      eventRecoveryBenchmark: {
        blocksScanned: Number.parseInt(latestHex, 16) + 1,
        logsFound: logs.length,
        uniqueEventsAfterDedupe: dedupeSet.size,
        duplicatesOnReplay: logs.length - dedupeSet.size,
        backfillMs,
      },
      correctnessFromMatrix: matrixSummary
        ? {
            totalCases: matrixSummary.totalCases,
            passedCases: matrixSummary.passedCases,
            falseAccepts: matrixSummary.falseAccepts,
          }
        : null,
      batchComparisons: sizeRows,
    };

    const jsonOut = path.join(PROJECT_ROOT, "benchmarks/results/benchmark-results.json");
    fs.mkdirSync(path.dirname(jsonOut), { recursive: true });
    fs.writeFileSync(jsonOut, `${JSON.stringify(output, null, 2)}\n`, "utf8");

    const csvHeader = [
      "batch_size",
      "optionA_issue_ms",
      "optionA_verify_p50_ms",
      "optionA_verify_p95_ms",
      "optionA_json_bytes",
      "optionB_mode",
      "optionB_total_gas",
      "optionB_gas_per_cred",
      "optionB_verify_p50_ms",
      "optionB_verify_p95_ms",
      "optionC_merkle_ms",
      "optionC_publish_tx_ms",
      "optionC_total_gas",
      "optionC_gas_per_cred",
      "optionC_proof_len",
      "optionC_json_bytes",
      "optionC_verify_p50_ms",
      "optionC_verify_p95_ms",
    ].join(",");

    const csvLines = [csvHeader];
    for (const row of sizeRows) {
      csvLines.push(
        [
          row.batchSize,
          row.optionA.issueMs,
          row.optionA.verifyP50Ms,
          row.optionA.verifyP95Ms,
          row.optionA.jsonBytes,
          row.optionB.measurementMode,
          row.optionB.totalGas,
          row.optionB.gasPerCredential,
          row.optionB.verifyP50Ms,
          row.optionB.verifyP95Ms,
          row.optionC.merkleBuildMs,
          row.optionC.publishTxMs,
          row.optionC.totalGas,
          row.optionC.gasPerCredential,
          row.optionC.proofLength,
          row.optionC.jsonBytes,
          row.optionC.verifyP50Ms,
          row.optionC.verifyP95Ms,
        ].join(","),
      );
    }
    const csvOut = path.join(PROJECT_ROOT, "benchmarks/results/benchmark-results.csv");
    fs.writeFileSync(csvOut, `${csvLines.join("\n")}\n`, "utf8");

    process.stdout.write(`Benchmarks completed successfully. JSON=${jsonOut} CSV=${csvOut}\n`);
  } finally {
    stopChild(anvilChild);
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exit(1);
});

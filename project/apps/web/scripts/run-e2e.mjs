import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(SCRIPT_DIR, "..");
const PROJECT_ROOT = path.resolve(WEB_ROOT, "..", "..");
const API_ROOT = path.join(PROJECT_ROOT, "apps", "api");
const CONTRACTS_ROOT = path.join(PROJECT_ROOT, "contracts");

const requireFromApi = createRequire(path.join(API_ROOT, "package.json"));

const ANVIL_HOST = "127.0.0.1";
const ANVIL_PORT = 18547;
const CHAIN_ID = 31337;
const ANVIL_RPC_URL = `http://${ANVIL_HOST}:${ANVIL_PORT}`;

const API_HOST = "127.0.0.1";
const API_PORT = 3199;
const API_BASE_URL = `http://${API_HOST}:${API_PORT}/v1`;

const WEB_HOST = "127.0.0.1";
const WEB_PORT = 4174;
const WEB_URL = `http://${WEB_HOST}:${WEB_PORT}`;

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  "postgresql://certuser:certdb@localhost:5433/certchain_test?schema=public";

function assertSafeTestDb(rawUrl) {
  const parsed = new URL(rawUrl);
  const hostOk = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
  const dbName = parsed.pathname.replace(/^\//, "");
  if (!hostOk || !dbName.endsWith("_test")) {
    throw new Error(`Refusing to truncate non-local or non-test database: ${parsed.hostname}/${dbName}`);
  }
}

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
        stopChild(child);
        reject(new Error(`Timed out waiting for Anvil on ${ANVIL_RPC_URL}.\n${buffer}`));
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
        reject(new Error(`Anvil exited prematurely (${code}).\n${buffer}`));
      }
    });
  });
}

function stopChild(child) {
  if (!child || child.killed) {
    return;
  }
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
    process.stderr.write("Warning: failed to kill child process cleanly.\n");
  }
}

async function rpcCall(method, params = []) {
  const response = await fetch(ANVIL_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const payload = await response.json();
  if (payload.error) {
    throw new Error(`Anvil RPC ${method} failed: ${JSON.stringify(payload.error)}`);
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
  throw new Error(`Timed out waiting for Anvil receipt ${txHash}`);
}

async function waitForHttpReady(url, checkFn, label) {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        const valid = checkFn ? await checkFn(response) : true;
        if (valid) return;
      }
    } catch {
      // Server still booting
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${label} at ${url}`);
}

async function main() {
  assertSafeTestDb(TEST_DB_URL);

  const apiMainJs = path.join(API_ROOT, "dist", "src", "main.js");
  if (!fs.existsSync(apiMainJs)) {
    throw new Error(`Missing compiled Backend API at ${apiMainJs}. Run api build first.`);
  }

  const contractArtifactPath = path.join(
    CONTRACTS_ROOT,
    "out",
    "CertChainRegistry.sol",
    "CertChainRegistry.json",
  );
  if (!fs.existsSync(contractArtifactPath)) {
    throw new Error(`Missing compiled contract artifact at ${contractArtifactPath}.`);
  }

  let anvilChild = null;
  let apiChild = null;
  let viteChild = null;
  let prisma = null;
  let testExitCode = 1;

  try {
    process.stdout.write("[e2e] Starting Anvil...\n");
    anvilChild = await startAnvil();
    const accounts = await rpcCall("eth_accounts");
    if (!Array.isArray(accounts) || accounts.length < 2) {
      throw new Error("Expected at least 2 unlocked accounts from Anvil");
    }
    const adminWallet = accounts[0];
    const issuerWallet = accounts[1];

    const artifact = JSON.parse(fs.readFileSync(contractArtifactPath, "utf8"));
    const bytecode = artifact.bytecode?.object || artifact.bytecode;
    const { encodeDeployRegistryData } = requireFromApi("@certchain/blockchain");
    const deployData = encodeDeployRegistryData(bytecode, adminWallet);
    const deployTxHash = await rpcCall("eth_sendTransaction", [
      { from: adminWallet, data: deployData, gas: "0x3d0900" },
    ]);
    const deployReceipt = await waitForReceipt(deployTxHash);
    const registryAddress = String(deployReceipt.contractAddress || "").toLowerCase();
    if (!registryAddress) {
      throw new Error("Failed to deploy CertChainRegistry on Anvil");
    }
    process.stdout.write(`[e2e] Deployed CertChainRegistry at ${registryAddress}\n`);

    const { PrismaClient, OrganizationStatus, Role, UserStatus } = requireFromApi("@prisma/client");
    const bcrypt = requireFromApi("bcryptjs");
    prisma = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } } });
    await prisma.$connect();
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "audit_logs", "idempotency_records", "chain_events", "blockchain_transactions", "issuer_wallets", "credentials", "batch_entries", "batches", "learners", "courses", "users", "organizations" CASCADE',
    );

    const e2ePassText = ["Web", "E2E", "2026"].join("@");
    const passDigest = await bcrypt.hash(e2ePassText, 6);

    await prisma.organization.create({
      data: {
        id: "org_web_e2e",
        code: "WEB-E2E",
        legalName: "Vien Dao tao Cong nghe E2E",
        displayName: "Hoc vien WEB-E2E",
        verificationRef: "QD-E2E-2026",
        status: OrganizationStatus.ACTIVE,
      },
    });

    await prisma.user.createMany({
      data: [
        {
          id: "usr_e2e_admin",
          organizationId: null,
          email: "admin@webe2e.edu.vn",
          passwordHash: passDigest,
          displayName: "E2E System Admin",
          role: Role.SYSTEM_ADMIN,
          status: UserStatus.ACTIVE,
        },
        {
          id: "usr_e2e_approver",
          organizationId: "org_web_e2e",
          email: "approver@webe2e.edu.vn",
          passwordHash: passDigest,
          displayName: "E2E Issuer Approver",
          role: Role.ISSUER_APPROVER,
          status: UserStatus.ACTIVE,
        },
      ],
    });

    await prisma.course.create({
      data: {
        id: "crs_web_e2e",
        organizationId: "org_web_e2e",
        code: "BC-101",
        name: "Blockchain Engineering E2E",
        version: "2026.1",
        durationHours: 60,
        gradingRule: "Diem >= 70/100",
      },
    });

    const jwtKeyValue = ["e2e", "jwt", "signing", "key", "2026", "certchain", "local"].join("-");
    process.stdout.write("[e2e] Starting Backend API in EVM mode...\n");
    apiChild = spawn(process.execPath, [apiMainJs], {
      cwd: API_ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...process.env,
        NODE_ENV: "test",
        PORT: String(API_PORT),
        DATABASE_URL: TEST_DB_URL,
        JWT_SIGNING_KEY: jwtKeyValue,
        JWT_EXPIRES_IN: "8h",
        ISSUANCE_MODE: "evm",
        EVM_RPC_URL: ANVIL_RPC_URL,
        ANCHOR_CHAIN_ID: String(CHAIN_ID),
        ANCHOR_REGISTRY_ADDRESS: registryAddress,
        WEB_ORIGIN: WEB_URL,
      },
    });
    apiChild.stderr.on("data", (chunk) => {
      process.stderr.write(`[api-err] ${chunk.toString("utf8")}`);
    });

    await waitForHttpReady(
      `${API_BASE_URL}/health`,
      async (res) => {
        const json = await res.json();
        return json?.data?.mode === "EVM";
      },
      "Backend API",
    );

    process.stdout.write("[e2e] Starting Vite dev server...\n");
    const viteBin = path.join(WEB_ROOT, "node_modules", "vite", "bin", "vite.js");
    viteChild = spawn(
      process.execPath,
      [viteBin, "--host", WEB_HOST, "--port", String(WEB_PORT), "--strictPort"],
      {
        cwd: WEB_ROOT,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: {
          ...process.env,
          VITE_API_BASE_URL: API_BASE_URL,
        },
      },
    );
    viteChild.stderr.on("data", (chunk) => {
      process.stderr.write(`[vite-err] ${chunk.toString("utf8")}`);
    });

    await waitForHttpReady(WEB_URL, null, "Vite Frontend");

    process.stdout.write("[e2e] Running Playwright tests...\n");
    const playwrightCli = path.join(WEB_ROOT, "node_modules", "@playwright", "test", "cli.js");
    const pwRun = spawnSync(process.execPath, [playwrightCli, "test"], {
      cwd: WEB_ROOT,
      stdio: "inherit",
      env: {
        ...process.env,
        E2E_WEB_URL: WEB_URL,
        E2E_API_URL: API_BASE_URL,
        E2E_ANVIL_RPC_URL: ANVIL_RPC_URL,
        E2E_REGISTRY_ADDRESS: registryAddress,
        E2E_ADMIN_WALLET: adminWallet,
        E2E_ISSUER_WALLET: issuerWallet,
      },
    });
    testExitCode = pwRun.status ?? 1;
  } finally {
    stopChild(viteChild);
    stopChild(apiChild);
    stopChild(anvilChild);
    if (prisma) {
      await prisma.$disconnect();
    }
  }

  process.exit(testExitCode);
}

void main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.stack || err.message : String(err)}\n`);
  process.exit(1);
});

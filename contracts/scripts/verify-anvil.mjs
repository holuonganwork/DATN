import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveFoundryBinary, runFoundry } from './run-foundry.mjs';

const CONTRACT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANVIL_HOST = '127.0.0.1';
const ANVIL_PORT = 18545;
const CHAIN_ID = 31337;
const RPC_URL = `http://${ANVIL_HOST}:${ANVIL_PORT}`;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function writeIfChanged(filePath, nextContent) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
  if (existing !== nextContent) {
    fs.writeFileSync(filePath, nextContent, 'utf8');
  }
}

function runCommandOrThrow(binary, args, env = process.env) {
  const result = runFoundry(binary, args, { capture: true, env });
  if (result.status !== 0) {
    throw new Error(
      `${binary} ${args.join(' ')} failed (exit ${result.status}):\n${result.stdout || ''}\n${result.stderr || ''}`,
    );
  }
  return result.stdout.trim();
}

function hashSortedPair(leftHex, rightHex) {
  const left = leftHex.toLowerCase();
  const right = rightHex.toLowerCase();
  const ordered = BigInt(left) <= BigInt(right) ? [left, right] : [right, left];
  const packed = `0x${ordered[0].slice(2)}${ordered[1].slice(2)}`;
  return runCommandOrThrow('cast', ['keccak', packed]).toLowerCase();
}

function parseAnvilStartup(output) {
  const addresses = [];
  const keys = [];
  for (const line of output.split(/\r?\n/)) {
    const addrMatch = line.match(/^\(\d+\)\s+(0x[0-9a-fA-F]{40})\b/);
    if (addrMatch) {
      addresses.push(addrMatch[1].toLowerCase());
      continue;
    }
    const keyMatch = line.match(/^\(\d+\)\s+(0x[0-9a-fA-F]{64})\b/);
    if (keyMatch) {
      keys.push(keyMatch[1]);
    }
  }
  return { addresses, keys };
}

function startAnvil() {
  const anvilPath = resolveFoundryBinary('anvil');
  return new Promise((resolve, reject) => {
    const child = spawn(
      anvilPath,
      ['--host', ANVIL_HOST, '--port', String(ANVIL_PORT), '--chain-id', String(CHAIN_ID)],
      {
        cwd: CONTRACT_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );

    let buffer = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error(`Timed out waiting for Anvil on ${RPC_URL}.\nOutput:\n${buffer}`));
      }
    }, 20000);

    const handleChunk = (chunk) => {
      buffer += chunk.toString('utf8');
      if (!settled && buffer.includes(`Listening on ${ANVIL_HOST}:${ANVIL_PORT}`)) {
        const parsed = parseAnvilStartup(buffer);
        if (parsed.addresses.length >= 3 && parsed.keys.length >= 3) {
          settled = true;
          clearTimeout(timer);
          resolve({ child, ...parsed });
        }
      }
    };

    child.stdout.on('data', handleChunk);
    child.stderr.on('data', handleChunk);
    child.on('error', (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });
    child.on('exit', (code) => {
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
    child.kill('SIGTERM');
  } catch {
    // Ignore errors if the child process already terminated.
  }
}

function readBroadcastContractAddress() {
  const runLatestPath = path.join(
    CONTRACT_ROOT,
    'broadcast',
    'DeployRegistry.s.sol',
    String(CHAIN_ID),
    'run-latest.json',
  );
  assert(fs.existsSync(runLatestPath), `Missing broadcast output at ${runLatestPath}`);
  const broadcast = JSON.parse(fs.readFileSync(runLatestPath, 'utf8'));
  const deployTx = (broadcast.transactions || []).find(
    (tx) => tx.transactionType === 'CREATE' && tx.contractName === 'CertChainRegistry',
  );
  assert(deployTx?.contractAddress, 'Could not find deployed CertChainRegistry address in broadcast JSON.');
  return deployTx.contractAddress.toLowerCase();
}

function assertReceiptSucceeded(receiptJsonText, label) {
  const receipt = JSON.parse(receiptJsonText);
  const statusOk =
    receipt.status === '0x1' ||
    receipt.status === '1' ||
    receipt.status === 1 ||
    receipt.status === true;
  assert(statusOk, `${label} transaction did not succeed: ${receiptJsonText}`);
  assert(Array.isArray(receipt.logs) && receipt.logs.length >= 1, `${label} produced no event logs.`);
  return receipt;
}

async function main() {
  const anvil = await startAnvil();
  try {
    const [adminAddr, issuerAAddr, issuerBAddr] = anvil.addresses;
    const [adminKey, issuerAKey, issuerBKey] = anvil.keys;

    process.stdout.write(`Anvil ready at ${RPC_URL} (chainId=${CHAIN_ID}).\n`);

    runCommandOrThrow('forge', [
      'script',
      'script/DeployRegistry.s.sol:DeployRegistry',
      '--rpc-url',
      RPC_URL,
      '--broadcast',
      '--private-key',
      adminKey,
    ]);

    const registryAddress = readBroadcastContractAddress();
    const chainIdOutput = runCommandOrThrow('cast', ['chain-id', '--rpc-url', RPC_URL]);
    assert(chainIdOutput === String(CHAIN_ID), `Expected chain-id ${CHAIN_ID}, got ${chainIdOutput}`);

    const deployedCode = runCommandOrThrow('cast', ['code', registryAddress, '--rpc-url', RPC_URL]);
    assert(deployedCode && deployedCode !== '0x', `No bytecode deployed at ${registryAddress}`);
    process.stdout.write(`Deployed CertChainRegistry at ${registryAddress}.\n`);

    runCommandOrThrow(
      'forge',
      [
        'script',
        'script/SeedAnvil.s.sol:SeedAnvil',
        '--rpc-url',
        RPC_URL,
        '--broadcast',
        '--private-key',
        adminKey,
      ],
      {
        ...process.env,
        REGISTRY_ADDRESS: registryAddress,
        DEMO_ISSUER_ID: 'org_anvil_a',
        DEMO_ISSUER_WALLET: issuerAAddr,
      },
    );

    runCommandOrThrow('cast', [
      'send',
      registryAddress,
      'registerIssuer(string)',
      'org_anvil_b',
      '--rpc-url',
      RPC_URL,
      '--private-key',
      adminKey,
    ]);
    runCommandOrThrow('cast', [
      'send',
      registryAddress,
      'authorizeIssuerWallet(string,address)',
      'org_anvil_b',
      issuerBAddr,
      '--rpc-url',
      RPC_URL,
      '--private-key',
      adminKey,
    ]);

    const digest0 = runCommandOrThrow('cast', ['keccak', 'anvil-payload-0']).toLowerCase();
    const digest1 = runCommandOrThrow('cast', ['keccak', 'anvil-payload-1']).toLowerCase();

    const leaf0 = runCommandOrThrow('cast', [
      'call',
      registryAddress,
      'computeLocalLeaf(string,string,bytes32)(bytes32)',
      'org_anvil_a',
      'bat_anvil_01',
      digest0,
      '--rpc-url',
      RPC_URL,
    ]).toLowerCase();

    const leaf1 = runCommandOrThrow('cast', [
      'call',
      registryAddress,
      'computeLocalLeaf(string,string,bytes32)(bytes32)',
      'org_anvil_a',
      'bat_anvil_01',
      digest1,
      '--rpc-url',
      RPC_URL,
    ]).toLowerCase();

    const root = hashSortedPair(leaf0, leaf1);

    const publishReceiptRaw = runCommandOrThrow('cast', [
      'send',
      registryAddress,
      'publishBatch(string,string,bytes32)',
      'org_anvil_a',
      'bat_anvil_01',
      root,
      '--rpc-url',
      RPC_URL,
      '--private-key',
      issuerAKey,
      '--json',
    ]);
    assertReceiptSucceeded(publishReceiptRaw, 'publishBatch');

    const batchState = runCommandOrThrow('cast', [
      'call',
      registryAddress,
      'getBatch(string)((string,string,bytes32,address,uint64,bool))',
      'bat_anvil_01',
      '--rpc-url',
      RPC_URL,
    ]);
    assert(batchState.toLowerCase().includes(root), 'getBatch output missing expected Merkle root.');
    assert(batchState.toLowerCase().includes(issuerAAddr), 'getBatch output missing expected publisher.');

    const crossTenantRevoke = runFoundry(
      'cast',
      [
        'send',
        registryAddress,
        'revokeCredential(string,bytes32,bytes32[])',
        'bat_anvil_01',
        leaf0,
        `[${leaf1}]`,
        '--rpc-url',
        RPC_URL,
        '--private-key',
        issuerBKey,
      ],
      { capture: true },
    );
    assert(
      crossTenantRevoke.status !== 0,
      'Cross-tenant revocation by Issuer B unexpectedly succeeded.',
    );

    const revokeReceiptRaw = runCommandOrThrow('cast', [
      'send',
      registryAddress,
      'revokeCredential(string,bytes32,bytes32[])',
      'bat_anvil_01',
      leaf0,
      `[${leaf1}]`,
      '--rpc-url',
      RPC_URL,
      '--private-key',
      issuerAKey,
      '--json',
    ]);
    assertReceiptSucceeded(revokeReceiptRaw, 'revokeCredential');

    const revokedLeaf0 = runCommandOrThrow('cast', [
      'call',
      registryAddress,
      'isRevoked(string,bytes32)(bool)',
      'bat_anvil_01',
      leaf0,
      '--rpc-url',
      RPC_URL,
    ]);
    const revokedLeaf1 = runCommandOrThrow('cast', [
      'call',
      registryAddress,
      'isRevoked(string,bytes32)(bool)',
      'bat_anvil_01',
      leaf1,
      '--rpc-url',
      RPC_URL,
    ]);
    assert(revokedLeaf0 === 'true', `Expected leaf0 to be revoked, got ${revokedLeaf0}`);
    assert(revokedLeaf1 === 'false', `Expected leaf1 to remain active, got ${revokedLeaf1}`);

    const anvilManifest = `${JSON.stringify(
      {
        chainId: CHAIN_ID,
        network: 'anvil',
        contractName: 'CertChainRegistry',
        registryAddress,
        deployer: adminAddr,
        abiPath: '../abi/CertChainRegistry.abi.json',
      },
      null,
      2,
    )}\n`;
    writeIfChanged(path.join(CONTRACT_ROOT, 'deployments', '31337.json'), anvilManifest);

    const networksManifest = `${JSON.stringify(
      {
        networks: {
          '31337': {
            name: 'anvil',
            status: 'deployed',
            contractName: 'CertChainRegistry',
            registryAddress,
            manifestPath: './31337.json',
          },
          '84532': {
            name: 'base-sepolia',
            status: 'pending_deployment',
            contractName: 'CertChainRegistry',
            registryAddress: null,
            deployCommand:
              'forge script script/DeployRegistry.s.sol:DeployRegistry --rpc-url $BASE_SEPOLIA_RPC_URL --broadcast',
          },
        },
      },
      null,
      2,
    )}\n`;
    writeIfChanged(path.join(CONTRACT_ROOT, 'deployments', 'networks.json'), networksManifest);

    process.stdout.write(
      `Anvil E2E verification PASSED: registry=${registryAddress}, batch=bat_anvil_01, leaf0 revoked=true, leaf1 revoked=false.\n`,
    );
  } finally {
    stopAnvil(anvil.child);
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exit(1);
});

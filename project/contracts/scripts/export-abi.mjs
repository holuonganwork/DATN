import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARTIFACT_PATH = path.join(CONTRACT_ROOT, 'out', 'CertChainRegistry.sol', 'CertChainRegistry.json');
const OUTPUT_PATH = path.join(CONTRACT_ROOT, 'abi', 'CertChainRegistry.abi.json');

function buildAbiDocument() {
  if (!fs.existsSync(ARTIFACT_PATH)) {
    throw new Error(`Compiled artifact not found at ${ARTIFACT_PATH}. Run forge build first.`);
  }
  const artifact = JSON.parse(fs.readFileSync(ARTIFACT_PATH, 'utf8'));
  const solcVersion = artifact?.metadata?.compiler?.version || 'unknown';
  return `${JSON.stringify(
    {
      contractName: 'CertChainRegistry',
      solcVersion,
      abi: artifact.abi,
    },
    null,
    2,
  )}\n`;
}

const checkOnly = process.argv.includes('--check');
const expectedContent = buildAbiDocument();

if (checkOnly) {
  if (!fs.existsSync(OUTPUT_PATH)) {
    process.stderr.write(`Missing exported ABI file: ${OUTPUT_PATH}\n`);
    process.exit(1);
  }
  const existing = fs.readFileSync(OUTPUT_PATH, 'utf8');
  if (existing !== expectedContent) {
    process.stderr.write('ABI file is out of date with compiled artifact. Run npm run export:abi.\n');
    process.exit(1);
  }
  process.stdout.write('ABI check passed: abi/CertChainRegistry.abi.json is up to date.\n');
} else {
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, expectedContent, 'utf8');
  process.stdout.write(`Exported ABI to ${path.relative(CONTRACT_ROOT, OUTPUT_PATH)}\n`);
}

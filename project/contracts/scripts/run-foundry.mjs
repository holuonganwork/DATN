import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CONTRACT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveFoundryBinary(binaryName) {
  const exeName = process.platform === 'win32' ? `${binaryName}.exe` : binaryName;
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const candidates = [
    ...pathDirs.map((dir) => path.join(dir, exeName)),
    path.join(os.homedir(), '.foundry', 'bin', exeName),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return binaryName;
}

export function runFoundry(binaryName, args, options = {}) {
  const executable = resolveFoundryBinary(binaryName);
  const result = spawnSync(executable, args, {
    cwd: options.cwd || CONTRACT_ROOT,
    env: options.env || process.env,
    encoding: 'utf8',
    stdio: options.capture ? 'pipe' : 'inherit',
    windowsHide: true,
  });

  if (result.error) {
    throw new Error(`Failed to run ${binaryName}: ${result.error.message}`);
  }
  return result;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === path.resolve(fileURLToPath(import.meta.url))) {
  const [subcommand, ...rest] = process.argv.slice(2);
  if (!subcommand) {
    process.stderr.write('Usage: node scripts/run-foundry.mjs <forge-subcommand> [args...]\n');
    process.exit(2);
  }
  const result = runFoundry('forge', [subcommand, ...rest]);
  process.exit(result.status ?? 1);
}

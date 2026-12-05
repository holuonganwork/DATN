#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  parseTrustConfig,
  verifyCredentialPackage,
  type TrustConfig,
  type VerificationResult,
} from "@certchain/verifier-sdk";

const HELP_TEXT = `CertChain Independent Verifier CLI

Usage:
  certchain-verify --package <credential.json> --trust-config <trust.json> [--pdf <certificate.pdf>] [--json]
  certchain-verify --package <credential.json> --rpc <url> --chain-id <id> --registry <0x...> [--pdf <file.pdf>] [--json]

Options:
  -p, --package <path>       Path to exported credential JSON package (required)
      --pdf <path>           Optional path to certificate PDF file for SHA-256 check
  -t, --trust-config <path>  Path to trust configuration JSON ({ "trustedChains": [...] })
      --rpc <url>            Direct EVM JSON-RPC endpoint URL (when not using --trust-config)
      --chain-id <number>    Expected EVM Chain ID (required with --rpc)
      --registry <address>   Trusted CertChainRegistry contract address (required with --rpc)
      --timeout-ms <number>  RPC timeout in milliseconds (default: 10000)
      --json                 Print machine-readable JSON result
  -h, --help                 Show this help message

Exit codes:
  0  VALID
  1  INVALID / REVOKED / EXPIRED
  2  INCOMPLETE (RPC unavailable or failed to read required on-chain state)
  3  CLI usage or file read error
`;

export function formatReportText(result: VerificationResult): string {
  const lines: string[] = [
    `=== CERTCHAIN INDEPENDENT VERIFIER ===`,
    `Verdict : ${result.status} (Group: ${result.verdictGroup})`,
    `Summary : ${result.summary}`,
    `Checked : ${result.verifiedAt}`,
  ];

  if (result.credential) {
    lines.push(
      `Holder  : ${result.credential.holder} | Course: ${result.credential.courseName} | Result: ${result.credential.result}`,
      `Ids     : Cred=${result.credential.credentialId} | Issuer=${result.credential.issuerId} | Batch=${result.credential.batchId}`,
    );
  }

  if (result.anchor) {
    lines.push(
      `Anchor  : Chain=${result.anchor.chainId} | Registry=${result.anchor.registryAddress}`,
      `Root    : ${result.anchor.merkleRoot}`,
      `Leaf    : ${result.anchor.leaf}`,
    );
  }

  lines.push(`--- Step-by-step Checks (${result.checks.length}) ---`);
  for (const check of result.checks) {
    lines.push(`[${check.status.padEnd(11)}] ${check.label} — ${check.detail}`);
  }
  return `${lines.join("\n")}\n`;
}

export function exitCodeForStatus(status: VerificationResult["status"]): number {
  if (status === "VALID") return 0;
  if (status === "INCOMPLETE") return 2;
  return 1;
}

export async function runCli(
  argv: string[],
  io: {
    stdout?: (text: string) => void;
    stderr?: (text: string) => void;
    gatewayFactory?: Parameters<typeof verifyCredentialPackage>[0]["gatewayFactory"];
  } = {},
): Promise<number> {
  const stdout = io.stdout ?? ((text: string) => process.stdout.write(text));
  const stderr = io.stderr ?? ((text: string) => process.stderr.write(text));

  let values: {
    package?: string;
    pdf?: string;
    "trust-config"?: string;
    rpc?: string;
    "chain-id"?: string;
    registry?: string;
    "timeout-ms"?: string;
    json?: boolean;
    help?: boolean;
  };

  try {
    const parsed = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      options: {
        package: { type: "string", short: "p" },
        pdf: { type: "string" },
        "trust-config": { type: "string", short: "t" },
        rpc: { type: "string" },
        "chain-id": { type: "string" },
        registry: { type: "string" },
        "timeout-ms": { type: "string" },
        json: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
    values = parsed.values;
  } catch (error) {
    stderr(`CLI Error: ${error instanceof Error ? error.message : String(error)}\n`);
    stderr(HELP_TEXT);
    return 3;
  }

  if (values.help) {
    stdout(HELP_TEXT);
    return 0;
  }

  if (!values.package) {
    stderr("Missing required --package <path> argument.\n");
    stderr(HELP_TEXT);
    return 3;
  }

  let trustConfig: TrustConfig;
  const timeoutMs = values["timeout-ms"] ? Number(values["timeout-ms"]) : 10000;
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    stderr("Invalid --timeout-ms value: expected a positive integer.\n");
    return 3;
  }

  try {
    if (values["trust-config"]) {
      const rawTrustText = fs.readFileSync(path.resolve(values["trust-config"]), "utf8");
      trustConfig = parseTrustConfig(JSON.parse(rawTrustText));
    } else if (values.rpc && values["chain-id"] && values.registry) {
      trustConfig = parseTrustConfig({
        trustedChains: [
          {
            chainId: Number(values["chain-id"]),
            registryAddress: values.registry,
            rpcUrl: values.rpc,
            timeoutMs,
          },
        ],
      });
    } else {
      stderr(
        "Provide either --trust-config <file.json> OR inline --rpc <url> --chain-id <id> --registry <address>.\n",
      );
      return 3;
    }
  } catch (error) {
    stderr(
      `Trust config error: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 3;
  }

  let packageText: string;
  try {
    packageText = fs.readFileSync(path.resolve(values.package), "utf8");
  } catch (error) {
    stderr(
      `Unable to read package file "${values.package}": ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return 3;
  }

  let pdfBytes: Uint8Array | undefined;
  if (values.pdf) {
    try {
      pdfBytes = fs.readFileSync(path.resolve(values.pdf));
    } catch (error) {
      stderr(
        `Unable to read PDF file "${values.pdf}": ${error instanceof Error ? error.message : String(error)}\n`,
      );
      return 3;
    }
  }

  const result = await verifyCredentialPackage({
    packageInput: packageText,
    trustConfig,
    pdfBytes,
    gatewayFactory: io.gatewayFactory,
  });

  if (values.json) {
    stdout(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    stdout(formatReportText(result));
  }

  return exitCodeForStatus(result.status);
}

if (require.main === module) {
  void runCli(process.argv.slice(2)).then(
    (code) => {
      process.exit(code);
    },
    (error) => {
      process.stderr.write(
        `Unexpected CLI failure: ${error instanceof Error ? error.stack || error.message : String(error)}\n`,
      );
      process.exit(3);
    },
  );
}

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildMerkleTree,
  computePayloadDigest,
  computePdfSha256,
  normalizeAnchor,
  normalizePayload,
} from "@certchain/credential-core";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(SCRIPT_DIR, "..");
const FIXTURES_DIR = path.join(PKG_ROOT, "fixtures");

const REGISTRY_ADDRESS = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const CHAIN_ID = 31337;
const ISSUER_ID = "org_fixture_uet";
const BATCH_ID = "bat_fixture_2026_01";

fs.mkdirSync(FIXTURES_DIR, { recursive: true });

const validPdfBytes = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0/Kids[]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
  "utf8",
);
const tamperedPdfBytes = Buffer.from(validPdfBytes);
tamperedPdfBytes[tamperedPdfBytes.length - 2] = 0x21;

fs.writeFileSync(path.join(FIXTURES_DIR, "valid-sample.pdf"), validPdfBytes);
fs.writeFileSync(path.join(FIXTURES_DIR, "tampered-sample.pdf"), tamperedPdfBytes);

const validPdfHash = computePdfSha256(validPdfBytes);

const anchor = normalizeAnchor({
  chainId: CHAIN_ID,
  registryAddress: REGISTRY_ADDRESS,
  batchId: BATCH_ID,
  issuerId: ISSUER_ID,
});

const payload1 = normalizePayload({
  credentialId: "cred_fix_001",
  issuerId: ISSUER_ID,
  holder: "Nguyễn Thị Minh Hương",
  courseId: "crs_fix_bc101",
  courseName: "Kỹ thuật Blockchain & Hợp đồng thông minh",
  result: "Xuất sắc (9.4/10)",
  issuedAt: "2026-12-01T09:00:00Z",
  expiresAt: "2030-12-01T09:00:00Z",
  nonce: "0x1122334455667788",
  pdfSha256: validPdfHash,
});

const payload2 = normalizePayload({
  credentialId: "cred_fix_002",
  issuerId: ISSUER_ID,
  holder: "Trần Văn Bảo",
  courseId: "crs_fix_bc101",
  courseName: "Kỹ thuật Blockchain & Hợp đồng thông minh",
  result: "Giỏi (8.6/10)",
  issuedAt: "2026-12-01T09:00:00Z",
  expiresAt: null,
  nonce: "0x8877665544332211",
  pdfSha256: null,
});

const digest1 = computePayloadDigest(payload1);
const digest2 = computePayloadDigest(payload2);

const tree = buildMerkleTree([
  { key: "cred_fix_001", anchor, payloadDigest: digest1 },
  { key: "cred_fix_002", anchor, payloadDigest: digest2 },
]);

const validPackage = {
  payload: payload1,
  anchor,
  proof: {
    leaf: tree.leaves.cred_fix_001,
    path: tree.proofs.cred_fix_001,
    root: tree.root,
  },
};

fs.writeFileSync(
  path.join(FIXTURES_DIR, "valid-package.json"),
  `${JSON.stringify(validPackage, null, 2)}\n`,
);

// Same package with reversed top-level & nested keys to verify JCS key-order invariance
const reorderedPackage = {
  proof: {
    root: validPackage.proof.root,
    path: validPackage.proof.path,
    leaf: validPackage.proof.leaf,
  },
  anchor: {
    issuerId: anchor.issuerId,
    batchId: anchor.batchId,
    registryAddress: anchor.registryAddress,
    chainId: anchor.chainId,
  },
  payload: {
    pdfSha256: payload1.pdfSha256,
    nonce: payload1.nonce,
    expiresAt: payload1.expiresAt,
    issuedAt: payload1.issuedAt,
    result: payload1.result,
    courseName: payload1.courseName,
    courseId: payload1.courseId,
    holder: payload1.holder,
    issuerId: payload1.issuerId,
    credentialId: payload1.credentialId,
  },
};

fs.writeFileSync(
  path.join(FIXTURES_DIR, "reordered-keys-package.json"),
  `${JSON.stringify(reorderedPackage, null, 2)}\n`,
);

// Same Vietnamese holder in Unicode NFD decomposition
const nfdPackage = {
  ...validPackage,
  payload: {
    ...payload1,
    holder: payload1.holder.normalize("NFD"),
  },
};
fs.writeFileSync(
  path.join(FIXTURES_DIR, "nfd-vietnamese-package.json"),
  `${JSON.stringify(nfdPackage, null, 2)}\n`,
);

// Tampered payload
const tamperedPayloadPackage = {
  ...validPackage,
  payload: {
    ...payload1,
    result: "Thủ khoa (10/10)",
  },
};
fs.writeFileSync(
  path.join(FIXTURES_DIR, "tampered-payload-package.json"),
  `${JSON.stringify(tamperedPayloadPackage, null, 2)}\n`,
);

// Wrong Merkle proof (using sibling leaf proof of item 2 with item 1)
const wrongProofPackage = {
  ...validPackage,
  proof: {
    leaf: tree.leaves.cred_fix_001,
    path: [tree.leaves.cred_fix_001],
    root: tree.root,
  },
};
fs.writeFileSync(
  path.join(FIXTURES_DIR, "wrong-proof-package.json"),
  `${JSON.stringify(wrongProofPackage, null, 2)}\n`,
);

// Wrong batch / missing on-chain
const wrongBatchAnchor = normalizeAnchor({
  ...anchor,
  batchId: "bat_nonexistent_on_chain",
});
const wrongBatchTree = buildMerkleTree([
  { key: "cred_fix_001", anchor: wrongBatchAnchor, payloadDigest: digest1 },
]);
fs.writeFileSync(
  path.join(FIXTURES_DIR, "wrong-batch-package.json"),
  `${JSON.stringify(
    {
      payload: payload1,
      anchor: wrongBatchAnchor,
      proof: {
        leaf: wrongBatchTree.leaves.cred_fix_001,
        path: wrongBatchTree.proofs.cred_fix_001,
        root: wrongBatchTree.root,
      },
    },
    null,
    2,
  )}\n`,
);

// Expired credential
const expiredPayload = normalizePayload({
  ...payload1,
  credentialId: "cred_fix_expired",
  issuedAt: "2020-01-01T00:00:00Z",
  expiresAt: "2021-01-01T00:00:00Z",
});
const expiredDigest = computePayloadDigest(expiredPayload);
const expiredTree = buildMerkleTree([
  { key: "cred_fix_expired", anchor, payloadDigest: expiredDigest },
]);
fs.writeFileSync(
  path.join(FIXTURES_DIR, "expired-package.json"),
  `${JSON.stringify(
    {
      payload: expiredPayload,
      anchor,
      proof: {
        leaf: expiredTree.leaves.cred_fix_expired,
        path: expiredTree.proofs.cred_fix_expired,
        root: expiredTree.root,
      },
    },
    null,
    2,
  )}\n`,
);

// Untrusted chainId package
const untrustedAnchor = normalizeAnchor({
  ...anchor,
  chainId: 999999,
});
const untrustedTree = buildMerkleTree([
  { key: "cred_fix_001", anchor: untrustedAnchor, payloadDigest: digest1 },
]);
fs.writeFileSync(
  path.join(FIXTURES_DIR, "untrusted-chain-package.json"),
  `${JSON.stringify(
    {
      payload: payload1,
      anchor: untrustedAnchor,
      proof: {
        leaf: untrustedTree.leaves.cred_fix_001,
        path: untrustedTree.proofs.cred_fix_001,
        root: untrustedTree.root,
      },
    },
    null,
    2,
  )}\n`,
);

// Example Trust Config
fs.writeFileSync(
  path.join(FIXTURES_DIR, "trust-config.example.json"),
  `${JSON.stringify(
    {
      trustedChains: [
        {
          chainId: CHAIN_ID,
          registryAddress: REGISTRY_ADDRESS,
          rpcUrl: "http://127.0.0.1:8545",
          label: "Anvil Local EVM",
        },
      ],
    },
    null,
    2,
  )}\n`,
);

process.stdout.write(`Generated fixtures in ${FIXTURES_DIR}\n`);

import { createHash } from "node:crypto";

export const computePdfSha256 = (pdf: Uint8Array): string =>
  `0x${createHash("sha256").update(pdf).digest("hex")}`;

export const verifyPdfSha256 = (pdf: Uint8Array, expectedDigest: string): boolean =>
  /^0x[\da-fA-F]{64}$/.test(expectedDigest) &&
  computePdfSha256(pdf) === expectedDigest.toLowerCase();

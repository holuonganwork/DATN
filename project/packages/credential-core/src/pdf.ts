import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

export const computePdfSha256 = (pdf: Uint8Array): string =>
  `0x${bytesToHex(sha256(pdf))}`;

export const verifyPdfSha256 = (pdf: Uint8Array, expectedDigest: string): boolean =>
  /^0x[\da-fA-F]{64}$/.test(expectedDigest) &&
  computePdfSha256(pdf) === expectedDigest.toLowerCase();

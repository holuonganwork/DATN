import { Batch, BatchEntry, BatchStatus, EntryValidationStatus } from "@prisma/client";
import { toRfc3339UtcSeconds } from "@certchain/credential-core";
import { AppError } from "../../common/errors/app-error";
import { BatchPolicyError } from "./batch.policy";

export interface BatchEntryResponse {
  id: string;
  batchId: string;
  learnerId: string;
  credentialId: string;
  credentialCode: string | null;
  subjectRef: string;
  holderName: string;
  courseName: string;
  result: string;
  issuedAt: string;
  expiresAt: string | null;
  nonce: string;
  pdfFileName: string | null;
  pdfObjectKey?: string | null;
  pdfSha256: string | null;
  validationStatus: EntryValidationStatus;
  validationErrors: string[];
  payloadDigest: string | null;
  leaf: string | null;
  proofPath: string[];
}

export interface BatchResponse {
  id: string;
  code: string;
  organizationId: string;
  courseId: string;
  title: string;
  status: BatchStatus;
  chainId: number;
  registryAddress: string;
  merkleRoot: string | null;
  inputDigest: string | null;
  entryCount: number;
  issuanceRef: string | null;
  failureCode: string | null;
  createdById: string;
  approvedById: string | null;
  frozenAt: string | null;
  confirmedAt: string | null;
  reissueOfCredentialId: string | null;
  createdAt: string;
  updatedAt: string;
  entries?: BatchEntryResponse[];
}

export const mapEntry = (entry: BatchEntry): BatchEntryResponse => ({
  id: entry.id,
  batchId: entry.batchId,
  learnerId: entry.learnerId,
  credentialId: entry.credentialId,
  credentialCode: entry.credentialCode ?? null,
  subjectRef: entry.subjectRefSnapshot,
  holderName: entry.holderNameSnapshot,
  courseName: entry.courseNameSnapshot,
  result: entry.result,
  issuedAt: toRfc3339UtcSeconds(entry.issuedAt),
  expiresAt: entry.expiresAt ? toRfc3339UtcSeconds(entry.expiresAt) : null,
  nonce: entry.nonce,
  pdfFileName: entry.pdfFileName,
  pdfSha256: entry.pdfSha256,
  validationStatus: entry.validationStatus,
  validationErrors: Array.isArray(entry.validationErrors)
    ? (entry.validationErrors as string[])
    : [],
  payloadDigest: entry.payloadDigest,
  leaf: entry.leaf,
  proofPath: Array.isArray(entry.proofJson) ? (entry.proofJson as string[]) : [],
});

export const mapBatch = (batch: Batch, entries?: BatchEntry[]): BatchResponse => ({
  id: batch.id,
  code: batch.code,
  organizationId: batch.organizationId,
  courseId: batch.courseId,
  title: batch.title,
  status: batch.status,
  chainId: batch.anchorChainId,
  registryAddress: batch.anchorRegistryAddress,
  merkleRoot: batch.merkleRoot,
  inputDigest: batch.inputDigest,
  entryCount: batch.entryCount,
  issuanceRef: batch.issuanceRef,
  failureCode: batch.failureCode,
  createdById: batch.createdById,
  approvedById: batch.approvedById,
  frozenAt: batch.frozenAt?.toISOString() ?? null,
  confirmedAt: batch.confirmedAt?.toISOString() ?? null,
  reissueOfCredentialId: batch.reissueOfCredentialId,
  createdAt: batch.createdAt.toISOString(),
  updatedAt: batch.updatedAt.toISOString(),
  ...(entries ? { entries: entries.map(mapEntry) } : {}),
});

export const runPolicy = <T>(fn: () => T): T => {
  try {
    return fn();
  } catch (error) {
    if (error instanceof BatchPolicyError) {
      throw new AppError(error.statusCode, error.code, error.message, error.details);
    }
    throw error;
  }
};

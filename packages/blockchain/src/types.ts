export type ChainOperation = "PUBLISH_BATCH" | "REVOKE_CREDENTIAL";

export type ChainSubmissionVerdict = "CONFIRMED" | "PENDING" | "FAILED" | "UNAVAILABLE";

export interface OnChainBatchState {
  exists: boolean;
  batchId: string;
  issuerId: string;
  merkleRoot: string;
  publishedBy: string;
  publishedAt: number;
}

export interface OnChainRevocationState {
  revoked: boolean;
  revokedAt: number;
}

export interface DecodedChainEvent {
  chainId: number;
  contractAddress: string;
  blockNumber: number;
  txHash: string;
  logIndex: number;
  eventName: "BatchPublished" | "CredentialRevoked" | string;
  payload: Record<string, unknown>;
}

export interface VerifySubmissionInput {
  operation: ChainOperation;
  txHash: string;
  chainId: number;
  registryAddress: string;
  issuerId: string;
  batchId: string;
  merkleRoot?: string;
  leaf?: string;
}

export interface VerifySubmissionResult {
  status: ChainSubmissionVerdict;
  blockNumber: number | null;
  confirmedAt: Date | null;
  failureCode?: string;
  failureMessage?: string;
  receipt?: Record<string, unknown>;
  events: DecodedChainEvent[];
}

export interface BlockchainGateway {
  readonly mode: "MOCK" | "EVM";
  isAuthorizedWallet(
    chainId: number,
    registryAddress: string,
    issuerId: string,
    walletAddress: string,
  ): Promise<boolean>;
  getAuthorizedWallet(
    chainId: number,
    registryAddress: string,
    issuerId: string,
  ): Promise<string | null>;
  getOnChainBatch(
    chainId: number,
    registryAddress: string,
    batchId: string,
  ): Promise<OnChainBatchState>;
  isLeafRevoked(
    chainId: number,
    registryAddress: string,
    batchId: string,
    leaf: string,
  ): Promise<OnChainRevocationState>;
  verifyTransactionSubmission(input: VerifySubmissionInput): Promise<VerifySubmissionResult>;
}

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

export interface BlockchainWalletReader {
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
}

export interface BlockchainStateReader {
  readonly mode: "MOCK" | "EVM";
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
}

export interface BlockchainTxVerifier {
  readonly mode: "MOCK" | "EVM";
  verifyTransactionSubmission(input: VerifySubmissionInput): Promise<VerifySubmissionResult>;
}

export interface GetRegistryEventsInput {
  chainId: number;
  registryAddress: string;
  fromBlock: number;
  toBlock: number;
}

export interface BlockchainEventReader {
  getLatestBlockNumber(chainId: number): Promise<number>;
  getRegistryEvents(input: GetRegistryEventsInput): Promise<DecodedChainEvent[]>;
}

export interface BlockchainGateway
  extends BlockchainWalletReader,
    BlockchainStateReader,
    BlockchainTxVerifier,
    BlockchainEventReader {}

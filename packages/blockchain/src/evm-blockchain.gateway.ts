import {
  createPublicClient,
  decodeEventLog,
  http,
  PublicClient,
  TransactionReceiptNotFoundError,
} from "viem";
import { CERTCHAIN_REGISTRY_ABI } from "./abi/certchain-registry.abi";
import { normalizeEvmAddress, normalizeHex32 } from "./calldata";
import {
  BlockchainGateway,
  DecodedChainEvent,
  GetRegistryEventsInput,
  OnChainBatchState,
  OnChainRevocationState,
  VerifySubmissionInput,
  VerifySubmissionResult,
} from "./types";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const sanitizeJsonValue = (value: unknown): unknown => {
  if (typeof value === "bigint") {
    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeJsonValue);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, sanitizeJsonValue(v)]),
    );
  }
  return value;
};

export interface EvmBlockchainGatewayOptions {
  rpcUrl: string;
  timeoutMs?: number;
}

export class EvmBlockchainGateway implements BlockchainGateway {
  readonly mode = "EVM" as const;
  private readonly client: PublicClient;

  constructor(options: EvmBlockchainGatewayOptions) {
    this.client = createPublicClient({
      cacheTime: 0,
      transport: http(options.rpcUrl, {
        timeout: options.timeoutMs ?? 10000,
        retryCount: 1,
      }),
    });
  }

  private async ensureChainMatches(expectedChainId: number): Promise<void> {
    const actualChainId = await this.client.getChainId();
    if (actualChainId !== expectedChainId) {
      throw new Error(
        `CHAIN_MISMATCH: RPC chainId=${actualChainId} does not match expected ${expectedChainId}`,
      );
    }
  }

  async isAuthorizedWallet(
    chainId: number,
    registryAddress: string,
    issuerId: string,
    walletAddress: string,
  ): Promise<boolean> {
    await this.ensureChainMatches(chainId);
    const result = await this.client.readContract({
      address: normalizeEvmAddress(registryAddress),
      abi: CERTCHAIN_REGISTRY_ABI,
      functionName: "isAuthorizedWallet",
      args: [issuerId, normalizeEvmAddress(walletAddress)],
    });
    return Boolean(result);
  }

  async getAuthorizedWallet(
    chainId: number,
    registryAddress: string,
    issuerId: string,
  ): Promise<string | null> {
    await this.ensureChainMatches(chainId);
    const wallet = await this.client.readContract({
      address: normalizeEvmAddress(registryAddress),
      abi: CERTCHAIN_REGISTRY_ABI,
      functionName: "getAuthorizedWallet",
      args: [issuerId],
    });
    const normalized = String(wallet).toLowerCase();
    return normalized === ZERO_ADDRESS ? null : normalized;
  }

  async getOnChainBatch(
    chainId: number,
    registryAddress: string,
    batchId: string,
  ): Promise<OnChainBatchState> {
    await this.ensureChainMatches(chainId);
    const record = await this.client.readContract({
      address: normalizeEvmAddress(registryAddress),
      abi: CERTCHAIN_REGISTRY_ABI,
      functionName: "getBatch",
      args: [batchId],
    });

    return {
      exists: Boolean(record.exists),
      batchId: record.batchId,
      issuerId: record.issuerId,
      merkleRoot: String(record.merkleRoot).toLowerCase(),
      publishedBy: String(record.publishedBy).toLowerCase(),
      publishedAt: Number(record.publishedAt),
    };
  }

  async isLeafRevoked(
    chainId: number,
    registryAddress: string,
    batchId: string,
    leaf: string,
  ): Promise<OnChainRevocationState> {
    await this.ensureChainMatches(chainId);
    const revokedAt = await this.client.readContract({
      address: normalizeEvmAddress(registryAddress),
      abi: CERTCHAIN_REGISTRY_ABI,
      functionName: "getRevokedAt",
      args: [batchId, normalizeHex32(leaf)],
    });
    const timestamp = Number(revokedAt);
    return {
      revoked: timestamp > 0,
      revokedAt: timestamp,
    };
  }

  async getLatestBlockNumber(chainId: number): Promise<number> {
    await this.ensureChainMatches(chainId);
    const blockNumber = await this.client.getBlockNumber();
    return Number(blockNumber);
  }

  async getRegistryEvents(input: GetRegistryEventsInput): Promise<DecodedChainEvent[]> {
    await this.ensureChainMatches(input.chainId);
    if (input.toBlock < input.fromBlock) {
      return [];
    }
    const registryAddress = normalizeEvmAddress(input.registryAddress);
    const expectedRegistry = registryAddress.toLowerCase();
    const logs = await this.client.getLogs({
      address: registryAddress,
      fromBlock: BigInt(input.fromBlock),
      toBlock: BigInt(input.toBlock),
    });

    const events: DecodedChainEvent[] = [];
    for (const log of logs) {
      if (!log.transactionHash || log.blockNumber === null || log.logIndex === null) {
        continue;
      }
      const decoded = this.decodeSingleLog(
        input.chainId,
        expectedRegistry,
        log.transactionHash,
        Number(log.blockNumber),
        {
          address: log.address,
          data: log.data,
          topics: log.topics,
          logIndex: Number(log.logIndex),
        },
      );
      if (decoded) {
        events.push(decoded);
      }
    }

    return events.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
  }

  async verifyTransactionSubmission(input: VerifySubmissionInput): Promise<VerifySubmissionResult> {
    const expectedRegistry = normalizeEvmAddress(input.registryAddress).toLowerCase();
    const txHash = normalizeHex32(input.txHash);

    let actualChainId: number;
    try {
      actualChainId = await this.client.getChainId();
    } catch (error) {
      return {
        status: "UNAVAILABLE",
        blockNumber: null,
        confirmedAt: null,
        failureCode: "RPC_UNAVAILABLE",
        failureMessage: error instanceof Error ? error.message : "Không thể kết nối EVM RPC",
        events: [],
      };
    }

    if (actualChainId !== input.chainId) {
      return {
        status: "FAILED",
        blockNumber: null,
        confirmedAt: null,
        failureCode: "CHAIN_MISMATCH",
        failureMessage: `RPC chainId=${actualChainId} không khớp ${input.chainId}`,
        events: [],
      };
    }

    let receipt;
    try {
      receipt = await this.client.getTransactionReceipt({ hash: txHash });
    } catch (error) {
      if (error instanceof TransactionReceiptNotFoundError) {
        return {
          status: "PENDING",
          blockNumber: null,
          confirmedAt: null,
          events: [],
        };
      }
      return {
        status: "UNAVAILABLE",
        blockNumber: null,
        confirmedAt: null,
        failureCode: "RPC_UNAVAILABLE",
        failureMessage: error instanceof Error ? error.message : "Lỗi truy vấn receipt từ EVM RPC",
        events: [],
      };
    }

    const blockNumber = Number(receipt.blockNumber);
    const sanitizedReceipt = sanitizeJsonValue({
      transactionHash: receipt.transactionHash,
      blockNumber: receipt.blockNumber,
      blockHash: receipt.blockHash,
      from: receipt.from,
      to: receipt.to,
      status: receipt.status,
      gasUsed: receipt.gasUsed,
      logsCount: receipt.logs.length,
    }) as Record<string, unknown>;

    if (receipt.status !== "success") {
      return {
        status: "FAILED",
        blockNumber,
        confirmedAt: null,
        failureCode: "TX_REVERTED",
        failureMessage: "Giao dịch bị revert trên chuỗi",
        receipt: sanitizedReceipt,
        events: [],
      };
    }

    if (!receipt.to || receipt.to.toLowerCase() !== expectedRegistry) {
      return {
        status: "FAILED",
        blockNumber,
        confirmedAt: null,
        failureCode: "CONTRACT_MISMATCH",
        failureMessage: "Địa chỉ hợp đồng đích của giao dịch không khớp registry tin cậy",
        receipt: sanitizedReceipt,
        events: [],
      };
    }

    const decodedEvents = this.decodeRegistryEvents(
      input.chainId,
      expectedRegistry,
      receipt.transactionHash,
      blockNumber,
      receipt.logs,
    );

    if (input.operation === "PUBLISH_BATCH") {
      return this.verifyPublishEvents(input, decodedEvents, blockNumber, sanitizedReceipt);
    }
    return this.verifyRevokeEvents(input, decodedEvents, blockNumber, sanitizedReceipt);
  }

  private decodeRegistryEvents(
    chainId: number,
    expectedRegistry: string,
    txHash: string,
    blockNumber: number,
    logs: Array<{
      address: string;
      data: `0x${string}`;
      topics: [] | [`0x${string}`, ...`0x${string}`[]];
      logIndex: number;
    }>,
  ): DecodedChainEvent[] {
    const events: DecodedChainEvent[] = [];
    for (const log of logs) {
      const decoded = this.decodeSingleLog(chainId, expectedRegistry, txHash, blockNumber, log);
      if (decoded) {
        events.push(decoded);
      }
    }
    return events;
  }

  private decodeSingleLog(
    chainId: number,
    expectedRegistry: string,
    txHash: string,
    blockNumber: number,
    log: {
      address: string;
      data: `0x${string}`;
      topics: [] | [`0x${string}`, ...`0x${string}`[]];
      logIndex: number;
    },
  ): DecodedChainEvent | null {
    if (log.address.toLowerCase() !== expectedRegistry || log.topics.length === 0) {
      return null;
    }
    try {
      const decoded = decodeEventLog({
        abi: CERTCHAIN_REGISTRY_ABI,
        data: log.data,
        topics: log.topics,
      });
      return {
        chainId,
        contractAddress: expectedRegistry,
        blockNumber,
        txHash: txHash.toLowerCase(),
        logIndex: Number(log.logIndex),
        eventName: decoded.eventName,
        payload: sanitizeJsonValue(decoded.args) as Record<string, unknown>,
      };
    } catch {
      // Ignore non-matching logs from the same transaction.
      return null;
    }
  }

  private verifyPublishEvents(
    input: VerifySubmissionInput,
    events: DecodedChainEvent[],
    blockNumber: number,
    receipt: Record<string, unknown>,
  ): VerifySubmissionResult {
    const match = events.find((ev) => ev.eventName === "BatchPublished");
    if (!match) {
      return {
        status: "FAILED",
        blockNumber,
        confirmedAt: null,
        failureCode: "EVENT_MISMATCH",
        failureMessage: "Không tìm thấy sự kiện BatchPublished trong receipt",
        receipt,
        events,
      };
    }

    const eventBatchId = String(match.payload.batchId ?? "");
    const eventIssuerId = String(match.payload.issuerId ?? "");
    const eventMerkleRoot = String(match.payload.merkleRoot ?? "").toLowerCase();
    const expectedRoot = (input.merkleRoot ?? "").toLowerCase();

    if (eventBatchId !== input.batchId || eventIssuerId !== input.issuerId) {
      return {
        status: "FAILED",
        blockNumber,
        confirmedAt: null,
        failureCode: "EVENT_MISMATCH",
        failureMessage: "BatchPublished event không khớp batchId hoặc issuerId",
        receipt,
        events,
      };
    }

    if (!expectedRoot || eventMerkleRoot !== expectedRoot) {
      return {
        status: "FAILED",
        blockNumber,
        confirmedAt: null,
        failureCode: "MERKLE_ROOT_MISMATCH",
        failureMessage: "Merkle root trong sự kiện BatchPublished không khớp lô đã đóng băng",
        receipt,
        events,
      };
    }

    const publishedAtSec = Number(match.payload.publishedAt ?? 0);
    return {
      status: "CONFIRMED",
      blockNumber,
      confirmedAt: publishedAtSec > 0 ? new Date(publishedAtSec * 1000) : new Date(),
      receipt,
      events,
    };
  }

  private verifyRevokeEvents(
    input: VerifySubmissionInput,
    events: DecodedChainEvent[],
    blockNumber: number,
    receipt: Record<string, unknown>,
  ): VerifySubmissionResult {
    const match = events.find((ev) => ev.eventName === "CredentialRevoked");
    if (!match) {
      return {
        status: "FAILED",
        blockNumber,
        confirmedAt: null,
        failureCode: "EVENT_MISMATCH",
        failureMessage: "Không tìm thấy sự kiện CredentialRevoked trong receipt",
        receipt,
        events,
      };
    }

    const eventBatchId = String(match.payload.batchId ?? "");
    const eventIssuerId = String(match.payload.issuerId ?? "");
    const eventLeaf = String(match.payload.leaf ?? "").toLowerCase();
    const expectedLeaf = (input.leaf ?? "").toLowerCase();

    if (
      eventBatchId !== input.batchId ||
      eventIssuerId !== input.issuerId ||
      !expectedLeaf ||
      eventLeaf !== expectedLeaf
    ) {
      return {
        status: "FAILED",
        blockNumber,
        confirmedAt: null,
        failureCode: "EVENT_MISMATCH",
        failureMessage: "CredentialRevoked event không khớp batchId, issuerId hoặc leaf",
        receipt,
        events,
      };
    }

    const revokedAtSec = Number(match.payload.revokedAt ?? 0);
    return {
      status: "CONFIRMED",
      blockNumber,
      confirmedAt: revokedAtSec > 0 ? new Date(revokedAtSec * 1000) : new Date(),
      receipt,
      events,
    };
  }
}

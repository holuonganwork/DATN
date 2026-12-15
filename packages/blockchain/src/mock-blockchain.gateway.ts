import {
  BlockchainGateway,
  DecodedChainEvent,
  GetRegistryEventsInput,
  OnChainBatchState,
  OnChainRevocationState,
  VerifySubmissionInput,
  VerifySubmissionResult,
} from "./types";

export type MockScenario =
  | "success"
  | "revert"
  | "timeout"
  | "wrong-root"
  | "duplicate-event"
  | "unauthorized-wallet"
  | "rpc-unavailable";

interface MockBatchRecord {
  issuerId: string;
  merkleRoot: string;
  publishedBy: string;
  publishedAt: number;
}

export class MockBlockchainGateway implements BlockchainGateway {
  readonly mode = "MOCK" as const;

  private scenario: MockScenario = "success";
  private blockCounter = 100;
  private readonly authorizedWallets = new Map<string, string>();
  private readonly batches = new Map<string, MockBatchRecord>();
  private readonly revocations = new Map<string, number>();
  private readonly eventLogs: DecodedChainEvent[] = [];

  setScenario(scenario: MockScenario): void {
    this.scenario = scenario;
  }

  reset(): void {
    this.scenario = "success";
    this.blockCounter = 100;
    this.authorizedWallets.clear();
    this.batches.clear();
    this.revocations.clear();
    this.eventLogs.length = 0;
  }

  advanceBlock(steps = 1): number {
    this.blockCounter += steps;
    return this.blockCounter;
  }

  seedEvent(event: DecodedChainEvent): void {
    this.eventLogs.push({
      ...event,
      contractAddress: event.contractAddress.toLowerCase(),
      txHash: event.txHash.toLowerCase(),
    });
    if (event.blockNumber > this.blockCounter) {
      this.blockCounter = event.blockNumber;
    }
  }

  authorizeWallet(issuerId: string, walletAddress: string): void {
    this.authorizedWallets.set(issuerId, walletAddress.toLowerCase());
  }

  revokeWallet(issuerId: string): void {
    this.authorizedWallets.delete(issuerId);
  }

  seedBatch(batchId: string, record: MockBatchRecord): void {
    this.batches.set(batchId, {
      ...record,
      merkleRoot: record.merkleRoot.toLowerCase(),
      publishedBy: record.publishedBy.toLowerCase(),
    });
  }

  seedRevocation(batchId: string, leaf: string, revokedAtSec?: number): void {
    this.revocations.set(
      `${batchId}:${leaf.toLowerCase()}`,
      revokedAtSec ?? Math.floor(Date.now() / 1000),
    );
  }

  async isAuthorizedWallet(
    _chainId: number,
    _registryAddress: string,
    issuerId: string,
    walletAddress: string,
  ): Promise<boolean> {
    if (this.scenario === "unauthorized-wallet") {
      return false;
    }
    if (this.scenario === "rpc-unavailable") {
      throw new Error("Mock RPC unavailable");
    }
    const stored = this.authorizedWallets.get(issuerId);
    if (!stored) {
      return false;
    }
    return stored === walletAddress.toLowerCase();
  }

  async getAuthorizedWallet(
    _chainId: number,
    _registryAddress: string,
    issuerId: string,
  ): Promise<string | null> {
    if (this.scenario === "rpc-unavailable") {
      throw new Error("Mock RPC unavailable");
    }
    return this.authorizedWallets.get(issuerId) ?? null;
  }

  async getOnChainBatch(
    _chainId: number,
    _registryAddress: string,
    batchId: string,
  ): Promise<OnChainBatchState> {
    if (this.scenario === "rpc-unavailable" || this.scenario === "timeout") {
      throw new Error("Mock RPC timeout / unavailable");
    }
    const record = this.batches.get(batchId);
    if (!record) {
      return {
        exists: false,
        batchId: "",
        issuerId: "",
        merkleRoot: "0x0000000000000000000000000000000000000000000000000000000000000000",
        publishedBy: "0x0000000000000000000000000000000000000000",
        publishedAt: 0,
      };
    }
    return {
      exists: true,
      batchId,
      issuerId: record.issuerId,
      merkleRoot: record.merkleRoot,
      publishedBy: record.publishedBy,
      publishedAt: record.publishedAt,
    };
  }

  async isLeafRevoked(
    _chainId: number,
    _registryAddress: string,
    batchId: string,
    leaf: string,
  ): Promise<OnChainRevocationState> {
    if (this.scenario === "rpc-unavailable" || this.scenario === "timeout") {
      throw new Error("Mock RPC timeout / unavailable");
    }
    const ts = this.revocations.get(`${batchId}:${leaf.toLowerCase()}`) ?? 0;
    return {
      revoked: ts > 0,
      revokedAt: ts,
    };
  }

  async getLatestBlockNumber(_chainId: number): Promise<number> {
    if (this.scenario === "rpc-unavailable" || this.scenario === "timeout") {
      throw new Error("Mock RPC timeout / unavailable");
    }
    return this.blockCounter;
  }

  async getRegistryEvents(input: GetRegistryEventsInput): Promise<DecodedChainEvent[]> {
    if (this.scenario === "rpc-unavailable" || this.scenario === "timeout") {
      throw new Error("Mock RPC timeout / unavailable");
    }
    if (input.toBlock < input.fromBlock) {
      return [];
    }
    const targetContract = input.registryAddress.toLowerCase();
    return this.eventLogs
      .filter(
        (ev) =>
          ev.chainId === input.chainId &&
          ev.contractAddress.toLowerCase() === targetContract &&
          ev.blockNumber >= input.fromBlock &&
          ev.blockNumber <= input.toBlock,
      )
      .sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
  }

  async verifyTransactionSubmission(input: VerifySubmissionInput): Promise<VerifySubmissionResult> {
    if (this.scenario === "timeout" || this.scenario === "rpc-unavailable") {
      return {
        status: "UNAVAILABLE",
        blockNumber: null,
        confirmedAt: null,
        failureCode: "RPC_TIMEOUT",
        failureMessage: "Mock RPC timeout while fetching receipt",
        events: [],
      };
    }

    this.blockCounter += 1;
    const blockNumber = this.blockCounter;
    const txHash = input.txHash.toLowerCase();
    const contractAddress = input.registryAddress.toLowerCase();
    const actorWallet =
      this.authorizedWallets.get(input.issuerId) ?? "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
    const nowSec = Math.floor(Date.now() / 1000);

    if (this.scenario === "revert") {
      return {
        status: "FAILED",
        blockNumber,
        confirmedAt: null,
        failureCode: "TX_REVERTED",
        failureMessage: "Mock transaction reverted on-chain",
        receipt: {
          transactionHash: txHash,
          blockNumber,
          status: "reverted",
        },
        events: [],
      };
    }

    if (input.operation === "PUBLISH_BATCH") {
      const actualRoot =
        this.scenario === "wrong-root"
          ? `0x${"f".repeat(64)}`
          : (input.merkleRoot ?? `0x${"0".repeat(64)}`).toLowerCase();

      const event = {
        chainId: input.chainId,
        contractAddress,
        blockNumber,
        txHash,
        logIndex: 0,
        eventName: "BatchPublished",
        payload: {
          batchId: input.batchId,
          issuerId: input.issuerId,
          merkleRoot: actualRoot,
          publishedBy: actorWallet,
          publishedAt: nowSec,
        },
      };

      if (this.scenario === "wrong-root") {
        return {
          status: "FAILED",
          blockNumber,
          confirmedAt: null,
          failureCode: "MERKLE_ROOT_MISMATCH",
          failureMessage: "Merkle root trong sự kiện BatchPublished không khớp lô đã đóng băng",
          receipt: {
            transactionHash: txHash,
            blockNumber,
            status: "success",
          },
          events: [event],
        };
      }

      this.batches.set(input.batchId, {
        issuerId: input.issuerId,
        merkleRoot: actualRoot,
        publishedBy: actorWallet,
        publishedAt: nowSec,
      });
      this.eventLogs.push(event);

      const events = this.scenario === "duplicate-event" ? [event, { ...event }] : [event];

      return {
        status: "CONFIRMED",
        blockNumber,
        confirmedAt: new Date(nowSec * 1000),
        receipt: {
          transactionHash: txHash,
          blockNumber,
          status: "success",
        },
        events,
      };
    }

    const targetLeaf = (input.leaf ?? `0x${"0".repeat(64)}`).toLowerCase();
    const revokeEvent = {
      chainId: input.chainId,
      contractAddress,
      blockNumber,
      txHash,
      logIndex: 0,
      eventName: "CredentialRevoked",
      payload: {
        batchId: input.batchId,
        issuerId: input.issuerId,
        leaf: targetLeaf,
        revokedBy: actorWallet,
        revokedAt: nowSec,
      },
    };

    this.revocations.set(`${input.batchId}:${targetLeaf}`, nowSec);
    this.eventLogs.push(revokeEvent);

    return {
      status: "CONFIRMED",
      blockNumber,
      confirmedAt: new Date(nowSec * 1000),
      receipt: {
        transactionHash: txHash,
        blockNumber,
        status: "success",
      },
      events:
        this.scenario === "duplicate-event" ? [revokeEvent, { ...revokeEvent }] : [revokeEvent],
    };
  }
}

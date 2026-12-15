import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  BlockchainGateway,
  EvmBlockchainGateway,
  MockBlockchainGateway,
} from "@certchain/blockchain";
import { AppEnv } from "../../config/env.schema";
import { BLOCKCHAIN_GATEWAY } from "./blockchain.tokens";
import { BullMqChainJobQueue, CHAIN_JOB_QUEUE, NoopChainJobQueue } from "./chain-queue.port";
import { ChainSubmissionsController } from "./chain-submissions.controller";
import { ChainSubmissionsService } from "./chain-submissions.service";

@Global()
@Module({
  controllers: [ChainSubmissionsController],
  providers: [
    {
      provide: BLOCKCHAIN_GATEWAY,
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppEnv, true>): BlockchainGateway => {
        const mode = config.get("ISSUANCE_MODE", { infer: true });
        if (mode === "evm") {
          const rpcUrl = config.get("EVM_RPC_URL", { infer: true });
          if (!rpcUrl) {
            throw new Error("EVM_RPC_URL is required when ISSUANCE_MODE=evm");
          }
          const timeoutMs = config.get("EVM_RPC_TIMEOUT_MS", { infer: true });
          return new EvmBlockchainGateway({ rpcUrl, timeoutMs });
        }
        return new MockBlockchainGateway();
      },
    },
    {
      provide: CHAIN_JOB_QUEUE,
      inject: [ConfigService],
      useFactory: (config: ConfigService<AppEnv, true>) => {
        const redisUrl = config.get("REDIS_URL", { infer: true });
        if (redisUrl) {
          return new BullMqChainJobQueue(redisUrl);
        }
        return new NoopChainJobQueue();
      },
    },
    ChainSubmissionsService,
  ],
  exports: [BLOCKCHAIN_GATEWAY, CHAIN_JOB_QUEUE, ChainSubmissionsService],
})
export class BlockchainModule {}

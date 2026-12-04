import { Global, Module } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  BlockchainGateway,
  EvmBlockchainGateway,
  MockBlockchainGateway,
} from "@certchain/blockchain";
import { AppEnv } from "../../config/env.schema";
import { BLOCKCHAIN_GATEWAY } from "./blockchain.tokens";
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
    ChainSubmissionsService,
  ],
  exports: [BLOCKCHAIN_GATEWAY, ChainSubmissionsService],
})
export class BlockchainModule {}

import { Module } from "@nestjs/common";
import { IssuanceModule } from "../issuance/issuance.module";
import { BatchEntriesService } from "./batch-entries.service";
import { BatchLifecycleService } from "./batch-lifecycle.service";
import { BatchPublishService } from "./batch-publish.service";
import { BatchesController } from "./batches.controller";
import { BatchesService } from "./batches.service";

@Module({
  imports: [IssuanceModule],
  controllers: [BatchesController],
  providers: [BatchEntriesService, BatchLifecycleService, BatchPublishService, BatchesService],
  exports: [BatchesService],
})
export class BatchesModule {}

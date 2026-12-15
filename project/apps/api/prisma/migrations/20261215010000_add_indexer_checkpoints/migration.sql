-- AlterTable
ALTER TABLE "blockchain_transactions"
    ADD COLUMN "retry_count" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "correlation_id" TEXT;

-- CreateTable
CREATE TABLE "indexer_checkpoints" (
    "id" TEXT NOT NULL,
    "chain_id" INTEGER NOT NULL,
    "contract_address" TEXT NOT NULL,
    "last_processed_block" INTEGER NOT NULL DEFAULT 0,
    "last_processed_log_index" INTEGER NOT NULL DEFAULT -1,
    "last_synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "indexer_checkpoints_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "indexer_checkpoints_chain_id_contract_address_key" ON "indexer_checkpoints"("chain_id", "contract_address");

-- CreateEnum
CREATE TYPE "IssuerWalletStatus" AS ENUM ('AUTHORIZED', 'REVOKED');

-- CreateEnum
CREATE TYPE "BlockchainOperation" AS ENUM ('PUBLISH_BATCH', 'REVOKE_CREDENTIAL');

-- CreateEnum
CREATE TYPE "BlockchainTxStatus" AS ENUM ('CREATED', 'AWAITING_SIGNATURE', 'SUBMITTED', 'CONFIRMED', 'FAILED', 'UNKNOWN');

-- CreateTable
CREATE TABLE "issuer_wallets" (
    "id" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "chain_id" INTEGER NOT NULL,
    "address" TEXT NOT NULL,
    "status" "IssuerWalletStatus" NOT NULL DEFAULT 'AUTHORIZED',
    "authorized_by_id" TEXT,
    "authorized_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),
    "revocation_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "issuer_wallets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "blockchain_transactions" (
    "id" TEXT NOT NULL,
    "operation" "BlockchainOperation" NOT NULL,
    "chain_id" INTEGER NOT NULL,
    "registry_address" TEXT NOT NULL,
    "organization_id" TEXT NOT NULL,
    "batch_id" TEXT,
    "credential_id" TEXT,
    "wallet_address" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "calldata" TEXT NOT NULL,
    "reason" TEXT,
    "tx_hash" TEXT,
    "status" "BlockchainTxStatus" NOT NULL DEFAULT 'AWAITING_SIGNATURE',
    "block_number" INTEGER,
    "receipt_json" JSONB,
    "failure_code" TEXT,
    "failure_message" TEXT,
    "confirmed_at" TIMESTAMP(3),
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "blockchain_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chain_events" (
    "id" TEXT NOT NULL,
    "chain_id" INTEGER NOT NULL,
    "contract_address" TEXT NOT NULL,
    "block_number" INTEGER NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "log_index" INTEGER NOT NULL,
    "event_name" TEXT NOT NULL,
    "payload_json" JSONB NOT NULL,
    "processed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chain_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "issuer_wallets_organization_id_status_idx" ON "issuer_wallets"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "issuer_wallets_chain_id_address_key" ON "issuer_wallets"("chain_id", "address");

-- CreateIndex
CREATE UNIQUE INDEX "issuer_wallets_one_authorized_per_org_chain_idx" ON "issuer_wallets"("organization_id", "chain_id") WHERE "status" = 'AUTHORIZED';

-- CreateIndex
CREATE INDEX "blockchain_transactions_organization_id_status_idx" ON "blockchain_transactions"("organization_id", "status");

-- CreateIndex
CREATE INDEX "blockchain_transactions_batch_id_idx" ON "blockchain_transactions"("batch_id");

-- CreateIndex
CREATE INDEX "blockchain_transactions_credential_id_idx" ON "blockchain_transactions"("credential_id");

-- CreateIndex
CREATE UNIQUE INDEX "blockchain_transactions_chain_id_registry_address_idempotency_key_key" ON "blockchain_transactions"("chain_id", "registry_address", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "blockchain_transactions_chain_id_tx_hash_key" ON "blockchain_transactions"("chain_id", "tx_hash");

-- CreateIndex
CREATE INDEX "chain_events_chain_id_contract_address_block_number_idx" ON "chain_events"("chain_id", "contract_address", "block_number");

-- CreateIndex
CREATE UNIQUE INDEX "chain_events_chain_id_contract_address_tx_hash_log_index_key" ON "chain_events"("chain_id", "contract_address", "tx_hash", "log_index");

-- AddForeignKey
ALTER TABLE "issuer_wallets" ADD CONSTRAINT "issuer_wallets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blockchain_transactions" ADD CONSTRAINT "blockchain_transactions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blockchain_transactions" ADD CONSTRAINT "blockchain_transactions_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "blockchain_transactions" ADD CONSTRAINT "blockchain_transactions_credential_id_fkey" FOREIGN KEY ("credential_id") REFERENCES "credentials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

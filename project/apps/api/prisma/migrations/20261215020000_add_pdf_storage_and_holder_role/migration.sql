-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'HOLDER';

-- AlterTable
ALTER TABLE "users"
    ADD COLUMN "learner_id" TEXT;

-- AlterTable
ALTER TABLE "batch_entries"
    ADD COLUMN "credential_code" TEXT,
    ADD COLUMN "pdf_object_key" TEXT;

-- AlterTable
ALTER TABLE "credentials"
    ADD COLUMN "pdf_object_key" TEXT,
    ADD COLUMN "package_object_key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "users_learner_id_key" ON "users"("learner_id");

-- CreateIndex
CREATE UNIQUE INDEX "batch_entries_credential_code_key" ON "batch_entries"("credential_code");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_learner_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "learners"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- CreateEnum
CREATE TYPE "VatMode" AS ENUM ('WithVat', 'NoVat');

-- AlterTable
ALTER TABLE "Job" ADD COLUMN     "costEstimateServiceChargeActive" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "vatMode" "VatMode";


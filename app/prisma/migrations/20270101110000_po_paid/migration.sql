-- Purchase orders: payment is separate from approval.
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "paid" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "paidBy" TEXT;
ALTER TABLE "PurchaseOrder" ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP(3);

-- Existing approved orders that already have a receipt count as paid.
UPDATE "PurchaseOrder"
SET "paid" = true, "paidBy" = COALESCE("approvedBy", "paidBy"), "paidAt" = COALESCE("approvedAt", "paidAt")
WHERE "status" = 'Approved' AND "receiptUrl" IS NOT NULL;

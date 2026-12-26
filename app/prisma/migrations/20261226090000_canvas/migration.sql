
-- CreateEnum
CREATE TYPE "CanvasProjectStatus" AS ENUM ('Active', 'Completed');

-- CreateEnum
CREATE TYPE "CanvasCategory" AS ENUM ('Labor', 'Materials', 'Transport', 'Furniture', 'Other');

-- CreateTable
CREATE TABLE "CanvasProject" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "client" TEXT,
    "location" TEXT,
    "startDate" DATE,
    "status" "CanvasProjectStatus" NOT NULL DEFAULT 'Active',
    "notes" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanvasProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanvasBudget" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "category" "CanvasCategory" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL DEFAULT 0,

    CONSTRAINT "CanvasBudget_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanvasExpense" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "category" "CanvasCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "date" DATE NOT NULL,
    "vatReceipt" BOOLEAN NOT NULL DEFAULT false,
    "receiptName" TEXT NOT NULL,
    "receiptUrl" TEXT NOT NULL,
    "receiptKind" TEXT NOT NULL,
    "aiFilled" BOOLEAN NOT NULL DEFAULT false,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanvasExpense_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CanvasBudget_projectId_category_key" ON "CanvasBudget"("projectId", "category");

-- CreateIndex
CREATE INDEX "CanvasExpense_projectId_date_idx" ON "CanvasExpense"("projectId", "date");

-- AddForeignKey
ALTER TABLE "CanvasBudget" ADD CONSTRAINT "CanvasBudget_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "CanvasProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CanvasExpense" ADD CONSTRAINT "CanvasExpense_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "CanvasProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Admins get the new page.
UPDATE "User" SET "pages" = "pages" || '{"canvas": true}'::jsonb WHERE "role" = 'Admin';

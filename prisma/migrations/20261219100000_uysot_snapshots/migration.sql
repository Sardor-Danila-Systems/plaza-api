-- CreateEnum
CREATE TYPE "UysotDataset" AS ENUM ('FLATS', 'CONTRACTS', 'PAYMENTS', 'DEBTS');

-- CreateTable
CREATE TABLE "UysotSnapshot" (
    "id" UUID NOT NULL,
    "dataset" "UysotDataset" NOT NULL,
    "fileName" TEXT NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "rows" JSONB NOT NULL,
    "importedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "importedById" UUID NOT NULL,

    CONSTRAINT "UysotSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UysotSnapshot_dataset_key" ON "UysotSnapshot"("dataset");

-- AddForeignKey
ALTER TABLE "UysotSnapshot" ADD CONSTRAINT "UysotSnapshot_importedById_fkey" FOREIGN KEY ("importedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

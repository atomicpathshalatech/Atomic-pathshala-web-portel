-- Point 6: Goals -> Batches -> Features -> Entitlements.
-- PURELY ADDITIVE: creates one enum and five tables plus their foreign keys.
-- It does NOT alter, drop or touch any existing table (batches/students stay
-- exactly as they are), so it is safe to apply on a production DB that is
-- already ahead of local. Apply with `prisma migrate deploy` (never `dev`).

-- CreateEnum
CREATE TYPE "FeatureScope" AS ENUM ('GOAL_COMMON', 'BATCH_SPECIFIC');

-- CreateTable
CREATE TABLE "goals" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "iconUrl" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "goals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goal_batches" (
    "goalId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "goal_batches_pkey" PRIMARY KEY ("goalId","batchId")
);

-- CreateTable
CREATE TABLE "features" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "scope" "FeatureScope" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "features_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goal_features" (
    "goalId" TEXT NOT NULL,
    "featureId" TEXT NOT NULL,

    CONSTRAINT "goal_features_pkey" PRIMARY KEY ("goalId","featureId")
);

-- CreateTable
CREATE TABLE "batch_features" (
    "batchId" TEXT NOT NULL,
    "featureId" TEXT NOT NULL,

    CONSTRAINT "batch_features_pkey" PRIMARY KEY ("batchId","featureId")
);

-- CreateIndex
CREATE UNIQUE INDEX "goals_key_key" ON "goals"("key");
CREATE INDEX "goals_isActive_idx" ON "goals"("isActive");
CREATE INDEX "goal_batches_batchId_idx" ON "goal_batches"("batchId");
CREATE UNIQUE INDEX "features_key_key" ON "features"("key");
CREATE INDEX "goal_features_featureId_idx" ON "goal_features"("featureId");
CREATE INDEX "batch_features_featureId_idx" ON "batch_features"("featureId");

-- AddForeignKey
ALTER TABLE "goal_batches" ADD CONSTRAINT "goal_batches_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "goal_batches" ADD CONSTRAINT "goal_batches_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "goal_features" ADD CONSTRAINT "goal_features_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "goals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "goal_features" ADD CONSTRAINT "goal_features_featureId_fkey" FOREIGN KEY ("featureId") REFERENCES "features"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "batch_features" ADD CONSTRAINT "batch_features_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "batch_features" ADD CONSTRAINT "batch_features_featureId_fkey" FOREIGN KEY ("featureId") REFERENCES "features"("id") ON DELETE CASCADE ON UPDATE CASCADE;

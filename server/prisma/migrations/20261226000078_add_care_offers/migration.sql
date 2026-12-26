BEGIN;

CREATE TABLE "CareOffer" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "submissionId" UUID NOT NULL,
  "plotId" UUID NOT NULL REFERENCES "Plot"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "reviewedById" UUID REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "reviewedAt" TIMESTAMP(3),
  "withdrawnAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CareOffer_status_check"
    CHECK ("status" IN ('pending', 'withdrawn', 'confirmed', 'declined')),
  CONSTRAINT "CareOffer_timestamps_check"
    CHECK (
      ("status" = 'pending' AND "reviewedAt" IS NULL AND "reviewedById" IS NULL AND "withdrawnAt" IS NULL) OR
      ("status" = 'withdrawn' AND "reviewedAt" IS NULL AND "reviewedById" IS NULL AND "withdrawnAt" IS NOT NULL) OR
      ("status" IN ('confirmed', 'declined') AND "reviewedAt" IS NOT NULL AND "withdrawnAt" IS NULL)
    )
);

CREATE UNIQUE INDEX "CareOffer_userId_submissionId_key" ON "CareOffer"("userId", "submissionId");
CREATE UNIQUE INDEX "CareOffer_plotId_userId_pending_key" ON "CareOffer"("plotId", "userId") WHERE "status" = 'pending';
CREATE INDEX "CareOffer_plotId_userId_createdAt_idx" ON "CareOffer"("plotId", "userId", "createdAt");
CREATE INDEX "CareOffer_plotId_status_createdAt_idx" ON "CareOffer"("plotId", "status", "createdAt");
CREATE INDEX "CareOffer_status_createdAt_idx" ON "CareOffer"("status", "createdAt");
CREATE INDEX "CareOffer_userId_status_idx" ON "CareOffer"("userId", "status");
CREATE INDEX "CareOffer_reviewedById_idx" ON "CareOffer"("reviewedById");

COMMIT;

CREATE TABLE "VisitorObservationReport" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "plotId" UUID NOT NULL REFERENCES "Plot"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "plotUncertain" BOOLEAN NOT NULL DEFAULT false,
  "plantId" UUID REFERENCES "Plant"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "submissionId" UUID NOT NULL,
  "submissionFingerprint" TEXT NOT NULL,
  "observedDate" DATE NOT NULL,
  "observations" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "notes" TEXT,
  "reporterContact" TEXT,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'followup', 'done', 'dismissed')),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "handledAt" TIMESTAMP(3),
  "handledById" UUID REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "VisitorObservationReport_submissionId_key" ON "VisitorObservationReport"("submissionId");
CREATE INDEX "VisitorObservationReport_status_createdAt_idx" ON "VisitorObservationReport"("status", "createdAt");
CREATE INDEX "VisitorObservationReport_status_handledAt_idx" ON "VisitorObservationReport"("status", "handledAt");
CREATE INDEX "VisitorObservationReport_plotId_idx" ON "VisitorObservationReport"("plotId");
CREATE INDEX "VisitorObservationReport_plantId_idx" ON "VisitorObservationReport"("plantId");
CREATE INDEX "VisitorObservationReport_handledById_idx" ON "VisitorObservationReport"("handledById");

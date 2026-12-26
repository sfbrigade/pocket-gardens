CREATE TABLE "VisitorObservationReport" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "plotId" UUID NOT NULL REFERENCES "Plot"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "plantId" UUID REFERENCES "Plant"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "submissionId" UUID NOT NULL,
  "submissionFingerprint" TEXT NOT NULL,
  "observedDate" DATE NOT NULL,
  "observations" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "handledAt" TIMESTAMP(3),
  "handledById" UUID REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "VisitorObservationReport_submissionId_key" ON "VisitorObservationReport"("submissionId");
CREATE INDEX "VisitorObservationReport_handledAt_createdAt_idx" ON "VisitorObservationReport"("handledAt", "createdAt");
CREATE INDEX "VisitorObservationReport_plotId_idx" ON "VisitorObservationReport"("plotId");
CREATE INDEX "VisitorObservationReport_plantId_idx" ON "VisitorObservationReport"("plantId");
CREATE INDEX "VisitorObservationReport_handledById_idx" ON "VisitorObservationReport"("handledById");

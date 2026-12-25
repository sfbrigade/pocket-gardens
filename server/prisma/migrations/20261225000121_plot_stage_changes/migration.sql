ALTER TABLE "Plot" ADD COLUMN "activeSince" TIMESTAMP(3);

CREATE TABLE "PlotStageChange" (
  "id" UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "plotId" UUID NOT NULL REFERENCES "Plot"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "fromStage" TEXT NOT NULL,
  "toStage" TEXT NOT NULL,
  "date" TIMESTAMP(3) NOT NULL,
  "note" TEXT,
  "staffPauseReason" TEXT,
  "createdById" UUID REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (CASE WHEN "toStage" = 'paused'
    THEN "note" IS NULL AND "staffPauseReason" IS NOT NULL AND length(trim("staffPauseReason")) > 0
    ELSE "staffPauseReason" IS NULL END)
);
CREATE INDEX "PlotStageChange_plotId_date_createdAt_idx" ON "PlotStageChange"("plotId", "date", "createdAt");

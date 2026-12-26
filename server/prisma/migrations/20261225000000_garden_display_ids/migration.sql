BEGIN;

ALTER TABLE "Plot" ADD COLUMN "displayNumber" INTEGER;

CREATE SEQUENCE "Plot_displayNumber_seq" AS INTEGER;

WITH numbered AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "createdAt" ASC, "id" ASC) AS num
  FROM "Plot"
)
UPDATE "Plot" AS p
SET "displayNumber" = numbered.num
FROM numbered
WHERE p."id" = numbered."id";

SELECT setval(
  '"Plot_displayNumber_seq"',
  COALESCE((SELECT MAX("displayNumber") FROM "Plot"), 1),
  EXISTS(SELECT 1 FROM "Plot")
);

ALTER TABLE "Plot"
  ALTER COLUMN "displayNumber" SET DEFAULT nextval('"Plot_displayNumber_seq"'::regclass),
  ALTER COLUMN "displayNumber" SET NOT NULL;

ALTER SEQUENCE "Plot_displayNumber_seq" OWNED BY "Plot"."displayNumber";

CREATE UNIQUE INDEX "Plot_displayNumber_key" ON "Plot"("displayNumber");

ALTER TABLE "Plot"
  ADD CONSTRAINT "Plot_displayNumber_check" CHECK ("displayNumber" > 0);

-- Match the exact historical UUID fallback to preserve custom garden titles.
UPDATE "Plot"
SET "name" = CASE
  WHEN NULLIF("streetAddress", '') IS NOT NULL
    THEN "streetAddress" || ' · PG-' || lpad("displayNumber"::text, GREATEST(4, length("displayNumber"::text)), '0')
  ELSE NULL
END
WHERE "name" = concat_ws(' · ', NULLIF("streetAddress", ''), "id"::text);

COMMIT;

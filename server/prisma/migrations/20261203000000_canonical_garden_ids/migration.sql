BEGIN;

ALTER TABLE "Plot" ALTER COLUMN "airtableId" DROP NOT NULL;

-- Match the exact old fallback to preserve custom garden titles.
UPDATE "Plot"
SET "name" = concat_ws(' · ', NULLIF("streetAddress", ''), 'pg_' || "id")
WHERE LEFT("airtableId", 3) = 'pg_'
  AND "airtableId" <> 'pg_' || "id"
  AND "name" = concat_ws(' · ', NULLIF("streetAddress", ''), "airtableId");

COMMIT;

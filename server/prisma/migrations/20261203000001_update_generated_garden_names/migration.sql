-- Update titles that still match the original fallback for unnamed gardens.
UPDATE "Plot"
SET "name" = concat_ws(' · ', NULLIF("streetAddress", ''), 'pg_' || "id")
WHERE LEFT("airtableId", 3) = 'pg_'
  AND "airtableId" <> 'pg_' || "id"
  AND "name" = concat_ws(' · ', NULLIF("streetAddress", ''), "airtableId");

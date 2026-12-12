BEGIN;

WITH normalized AS (
  SELECT
    id,
    NULLIF(btrim(regexp_replace(COALESCE("firstName", ''), '\s+', ' ', 'g')), '') AS fn,
    NULLIF(btrim(regexp_replace(COALESCE("lastName", ''), '\s+', ' ', 'g')), '') AS ln,
    NULLIF(btrim(regexp_replace(COALESCE("name", ''), '\s+', ' ', 'g')), '') AS full_name
  FROM "Person"
)
UPDATE "Person" AS p
SET
  "firstName" = CASE
    WHEN n.fn IS NOT NULL THEN n.fn
    WHEN n.ln IS NOT NULL
      AND n.full_name IS NOT NULL
      AND length(n.full_name) > length(n.ln) + 1
      AND lower(right(n.full_name, length(n.ln) + 1)) = ' ' || lower(n.ln)
      THEN left(n.full_name, length(n.full_name) - length(n.ln) - 1)
    WHEN n.ln IS NULL AND n.full_name IS NOT NULL
      THEN CASE
        WHEN strpos(n.full_name, ' ') > 0 THEN left(n.full_name, strpos(n.full_name, ' ') - 1)
        ELSE n.full_name
      END
    ELSE NULL
  END,
  "lastName" = CASE
    WHEN n.ln IS NOT NULL THEN n.ln
    WHEN n.fn IS NOT NULL
      AND n.full_name IS NOT NULL
      AND length(n.full_name) > length(n.fn) + 1
      AND lower(left(n.full_name, length(n.fn) + 1)) = lower(n.fn) || ' '
      THEN substring(n.full_name FROM length(n.fn) + 2)
    WHEN n.fn IS NULL AND n.full_name IS NOT NULL AND strpos(n.full_name, ' ') > 0
      THEN substring(n.full_name FROM strpos(n.full_name, ' ') + 1)
    ELSE NULL
  END
FROM normalized AS n
WHERE p.id = n.id;

ALTER TABLE "Person" DROP COLUMN "name";

COMMIT;

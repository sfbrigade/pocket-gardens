BEGIN;

-- Preserve legacy filenames. Any existing objects must be copied to the image prefix before deployment.
UPDATE "User" SET "image" = "picture" WHERE ("image" IS NULL OR "image" = '') AND "picture" IS NOT NULL;
ALTER TABLE "User" DROP COLUMN "picture";

COMMIT;

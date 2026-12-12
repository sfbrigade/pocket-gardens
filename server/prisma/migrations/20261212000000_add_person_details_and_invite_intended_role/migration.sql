BEGIN;

ALTER TABLE "Person" ADD COLUMN "participationAreas" TEXT;
ALTER TABLE "ZipCode" ALTER COLUMN "airtableId" DROP NOT NULL;

-- Keep imports intact and deduplicate concurrent app writes for the same code.
CREATE UNIQUE INDEX "ZipCode_app_code_key" ON "ZipCode" ("code") WHERE "airtableId" IS NULL;

ALTER TABLE "Invite" ADD COLUMN "intendedRole" TEXT NOT NULL DEFAULT 'user'
  CHECK ("intendedRole" IN ('user', 'admin'));

COMMIT;

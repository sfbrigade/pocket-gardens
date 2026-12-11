BEGIN;

ALTER TABLE "Person" ALTER COLUMN "airtableId" DROP NOT NULL;

UPDATE "Person"
SET "email" = NULLIF(btrim("email"), '')
WHERE "email" IS NOT NULL;

ALTER TABLE "Person" ALTER COLUMN "email" TYPE CITEXT;

CREATE INDEX "Person_email_idx" ON "Person"("email");

ALTER TABLE "Invite" ADD COLUMN "personId" UUID;

CREATE INDEX "Invite_personId_idx" ON "Invite"("personId");

ALTER TABLE "Invite" ADD CONSTRAINT "Invite_personId_fkey"
  FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;

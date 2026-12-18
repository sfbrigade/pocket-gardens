BEGIN;

-- Old registration links also contain a stock magic-link name. Without the
-- admission data they would be redeemable even after an invite was revoked.
DELETE FROM "Verification" WHERE "registration" IS NOT NULL;
ALTER TABLE "Verification" DROP COLUMN "registration";
DROP TABLE "Invite";

ALTER TABLE "User" ADD COLUMN "personLinkPending" BOOLEAN NOT NULL DEFAULT false;

DELETE FROM "Account" WHERE "providerId" = 'credential';

COMMIT;

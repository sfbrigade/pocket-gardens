BEGIN;

DROP INDEX "User_passwordResetToken_key";

ALTER TABLE "User"
    DROP COLUMN "isAdmin",
    DROP COLUMN "hashedPassword",
    DROP COLUMN "deactivatedAt",
    DROP COLUMN "passwordResetToken",
    DROP COLUMN "passwordResetExpiresAt";

COMMIT;

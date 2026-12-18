-- DropForeignKey
ALTER TABLE "Invite" DROP CONSTRAINT "Invite_acceptedById_fkey";

-- DropForeignKey
ALTER TABLE "Invite" DROP CONSTRAINT "Invite_createdById_fkey";

-- DropForeignKey
ALTER TABLE "Invite" DROP CONSTRAINT "Invite_personId_fkey";

-- DropForeignKey
ALTER TABLE "Invite" DROP CONSTRAINT "Invite_revokedById_fkey";

-- AlterTable
ALTER TABLE "Verification" DROP COLUMN "registration";

-- DropTable
DROP TABLE "Invite";

-- Purge legacy password credential rows while retaining Account for Better Auth internals.
DELETE FROM "Account" WHERE "providerId" = 'credential';

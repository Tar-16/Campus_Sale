-- AlterTable
ALTER TABLE "refresh_tokens" ADD COLUMN     "grace_token" TEXT,
ADD COLUMN     "grace_until" TIMESTAMPTZ(3);

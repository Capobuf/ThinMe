-- AlterEnum
ALTER TYPE "ActivityType" ADD VALUE 'shutdown';
ALTER TYPE "ActivityType" ADD VALUE 'agent_restart';

-- AlterTable
ALTER TABLE "ActivityTarget" ADD COLUMN     "sessionId" UUID;

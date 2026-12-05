-- CreateEnum
CREATE TYPE "ActivityType" AS ENUM ('adopt', 'config_apply');

-- CreateEnum
CREATE TYPE "TargetState" AS ENUM ('queued', 'dispatched', 'accepted', 'running', 'succeeded', 'failed', 'expired');

-- AlterEnum
ALTER TYPE "Enrollment" ADD VALUE 'adopting';
ALTER TYPE "Enrollment" ADD VALUE 'adopted';
ALTER TYPE "Enrollment" ADD VALUE 'failed';

-- AlterTable
ALTER TABLE "Device" ADD COLUMN     "appliedRevision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "configError" TEXT,
ADD COLUMN     "desiredCredentials" JSONB,
ADD COLUMN     "pendingReboot" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "receivedRevision" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Profile" ADD COLUMN     "adminPasswordHash" TEXT,
ADD COLUMN     "userPasswordHash" TEXT;

-- CreateTable
CREATE TABLE "Activity" (
    "id" UUID NOT NULL,
    "type" "ActivityType" NOT NULL,
    "actorId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityTarget" (
    "id" UUID NOT NULL,
    "activityId" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "state" "TargetState" NOT NULL DEFAULT 'queued',
    "phase" TEXT,
    "error" TEXT,
    "acceptedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ActivityTarget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Activity_createdAt_idx" ON "Activity"("createdAt");

-- CreateIndex
CREATE INDEX "ActivityTarget_deviceId_idx" ON "ActivityTarget"("deviceId");

-- CreateIndex
CREATE UNIQUE INDEX "ActivityTarget_activityId_deviceId_key" ON "ActivityTarget"("activityId", "deviceId");

-- AddForeignKey
ALTER TABLE "ActivityTarget" ADD CONSTRAINT "ActivityTarget_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "Activity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityTarget" ADD CONSTRAINT "ActivityTarget_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

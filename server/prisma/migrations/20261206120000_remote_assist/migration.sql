-- AlterEnum
ALTER TYPE "ActivityType" ADD VALUE 'assist_open';
ALTER TYPE "ActivityType" ADD VALUE 'assist_close';

-- CreateTable
CREATE TABLE "RemoteSession" (
    "id" UUID NOT NULL,
    "deviceId" UUID NOT NULL,
    "operatorId" UUID NOT NULL,
    "viewOnly" BOOLEAN NOT NULL,
    "bootId" UUID,
    "targetId" UUID NOT NULL,
    "password" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "RemoteSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RemoteSession_targetId_key" ON "RemoteSession"("targetId");

-- CreateIndex
CREATE INDEX "RemoteSession_deviceId_idx" ON "RemoteSession"("deviceId");

-- AddForeignKey
ALTER TABLE "RemoteSession" ADD CONSTRAINT "RemoteSession_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RemoteSession" ADD CONSTRAINT "RemoteSession_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "ActivityTarget"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The assistance policy (#35) with its default, in every profile and in each device's last desired configuration.
-- Disabled, as before: the revisions do not change.
UPDATE "Profile" SET "config" = '{"assist.mode": "disabled"}'::jsonb || "config";

UPDATE "Device" SET "desiredConfig" = '{"assist.mode": "disabled"}'::jsonb || "desiredConfig"
WHERE jsonb_typeof("desiredConfig") = 'object';

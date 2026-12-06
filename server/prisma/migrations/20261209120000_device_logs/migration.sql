-- AlterEnum
ALTER TYPE "ActivityType" ADD VALUE 'logs_read';

-- CreateTable
CREATE TABLE "DeviceLogs" (
    "deviceId" UUID NOT NULL,
    "targetId" UUID NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL,
    "truncated" BOOLEAN NOT NULL,
    "omitted" INTEGER NOT NULL,
    "entries" JSONB NOT NULL,

    CONSTRAINT "DeviceLogs_pkey" PRIMARY KEY ("deviceId")
);

-- AddForeignKey
ALTER TABLE "DeviceLogs" ADD CONSTRAINT "DeviceLogs_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE CASCADE ON UPDATE CASCADE;

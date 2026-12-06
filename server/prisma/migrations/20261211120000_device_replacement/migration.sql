-- AlterEnum
ALTER TYPE "Enrollment" ADD VALUE 'removed';

-- AlterTable
ALTER TABLE "Device" ADD COLUMN     "hardware" JSONB,
ADD COLUMN     "replacesId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "Device_replacesId_key" ON "Device"("replacesId");

-- AddForeignKey
ALTER TABLE "Device" ADD CONSTRAINT "Device_replacesId_fkey" FOREIGN KEY ("replacesId") REFERENCES "Device"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill from the inventory, whose vendor and serial the agent already filters for placeholders.
-- The firmware UUID is not in the inventory: it arrives with the next hello of an updated agent.
UPDATE "Device"
SET "hardware" = jsonb_build_object('uuid', NULL, 'vendor', "inventory"->'vendor', 'serial', "inventory"->'serial')
WHERE jsonb_typeof("inventory"->'serial') = 'string';

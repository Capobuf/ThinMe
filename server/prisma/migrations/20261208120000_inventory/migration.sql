-- AlterEnum
ALTER TYPE "ActivityType" ADD VALUE 'inventory_refresh';

-- AlterTable
ALTER TABLE "Device" ADD COLUMN     "inventory" JSONB;

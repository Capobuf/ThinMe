-- AlterEnum
ALTER TYPE "ActivityType" ADD VALUE 'reboot';

-- AlterTable
ALTER TABLE "ActivityTarget" ADD COLUMN     "bootId" UUID,
ALTER COLUMN "revision" DROP NOT NULL;

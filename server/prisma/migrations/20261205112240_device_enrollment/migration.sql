-- CreateEnum
CREATE TYPE "Enrollment" AS ENUM ('pending', 'registered', 'rejected', 'revoked');

-- AlterTable: devices created before enrollment were registered from the host, so they are registered.
ALTER TABLE "Device" ADD COLUMN     "addresses" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "capabilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "enrollment" "Enrollment" NOT NULL DEFAULT 'registered',
ADD COLUMN     "hostname" TEXT,
ADD COLUMN     "lastSeenAt" TIMESTAMP(3),
ADD COLUMN     "osName" TEXT;
ALTER TABLE "Device" ALTER COLUMN "enrollment" DROP DEFAULT;

-- CreateTable
CREATE TABLE "EnrollmentToken" (
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EnrollmentToken_pkey" PRIMARY KEY ("tokenHash")
);

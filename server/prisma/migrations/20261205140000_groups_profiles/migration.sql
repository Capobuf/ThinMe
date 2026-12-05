-- CreateEnum
CREATE TYPE "PolicyMode" AS ENUM ('INHERIT', 'ASSIGN', 'NONE');

-- AlterTable
ALTER TABLE "Settings" ADD COLUMN     "configRevision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "Profile" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "config" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Profile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Group" (
    "id" UUID NOT NULL,
    "parentId" UUID,
    "name" TEXT NOT NULL,
    "policyMode" "PolicyMode" NOT NULL DEFAULT 'INHERIT',
    "profileId" UUID,
    "overrides" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Group_pkey" PRIMARY KEY ("id"),
    -- One root, the company, with a fixed id (ROOT_GROUP_ID in the server); every other group has a parent.
    CONSTRAINT "Group_single_root" CHECK (("parentId" IS NULL) = ("id" = '00000000-0000-4000-8000-000000000000')),
    CONSTRAINT "Group_root_not_inherit" CHECK ("parentId" IS NOT NULL OR "policyMode" <> 'INHERIT'),
    CONSTRAINT "Group_profile_iff_assign" CHECK (("policyMode" = 'ASSIGN') = ("profileId" IS NOT NULL))
);

-- The company root: no profile until an admin assigns one.
INSERT INTO "Group" ("id", "name", "policyMode") VALUES ('00000000-0000-4000-8000-000000000000', '', 'NONE');

-- AlterTable: existing devices go under the root, like new ones.
ALTER TABLE "Device" ADD COLUMN     "desiredConfig" JSONB,
ADD COLUMN     "desiredRevision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "groupId" UUID NOT NULL DEFAULT '00000000-0000-4000-8000-000000000000',
ADD COLUMN     "overrides" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "Device" ALTER COLUMN "groupId" DROP DEFAULT;

-- CreateIndex
CREATE UNIQUE INDEX "Profile_name_key" ON "Profile"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Group_parentId_name_key" ON "Group"("parentId", "name");

-- AddForeignKey
ALTER TABLE "Device" ADD CONSTRAINT "Device_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Group" ADD CONSTRAINT "Group_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Group"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Group" ADD CONSTRAINT "Group_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "Profile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

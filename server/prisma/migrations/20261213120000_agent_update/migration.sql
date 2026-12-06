-- #50: aggiornamento remoto dell'agent
ALTER TYPE "ActivityType" ADD VALUE 'agent_update';
ALTER TABLE "Activity" ADD COLUMN "packageVersion" TEXT,
ADD COLUMN "packageSha256" TEXT;

-- CreateEnum
CREATE TYPE "AssistEnd" AS ENUM ('closed', 'disconnected', 'remote_closed', 'signed_out', 'policy', 'timeout', 'offline', 'rebooted', 'failed', 'server_restart');

-- AlterTable
ALTER TABLE "RemoteSession" ADD COLUMN     "endReason" "AssistEnd";

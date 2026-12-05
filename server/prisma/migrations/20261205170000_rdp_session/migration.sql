-- AlterTable
ALTER TABLE "Device" ADD COLUMN     "rdp" JSONB;

-- The RDP fields (slice 05) with their defaults, in every profile and in each device's last desired
-- configuration. An empty server means no RDP connection, as before: the revisions do not change.
UPDATE "Profile" SET "config" = '{"rdp.host": "", "rdp.port": "3389", "rdp.domain": "", "rdp.security": "auto", "rdp.certificate": "system", "rdp.certificatePem": "", "rdp.allMonitors": false, "rdp.clipboard": true, "rdp.audio": true, "rdp.printers": false, "rdp.reconnect": true, "rdp.desktopAccess": false, "rdp.rememberPassword": false}'::jsonb || "config";

UPDATE "Device" SET "desiredConfig" = '{"rdp.host": "", "rdp.port": "3389", "rdp.domain": "", "rdp.security": "auto", "rdp.certificate": "system", "rdp.certificatePem": "", "rdp.allMonitors": false, "rdp.clipboard": true, "rdp.audio": true, "rdp.printers": false, "rdp.reconnect": true, "rdp.desktopAccess": false, "rdp.rememberPassword": false}'::jsonb || "desiredConfig"
WHERE jsonb_typeof("desiredConfig") = 'object';

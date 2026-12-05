-- AlterTable
ALTER TABLE "Device" ADD COLUMN     "pendingLogout" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "Asset" (
    "sha256" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Asset_pkey" PRIMARY KEY ("sha256")
);

-- The desktop fields (slice 06) with their defaults, in every profile and in each device's last desired
-- configuration. Unlike the RDP fields these defaults change the device (no suspend, terminal denied, the
-- desktop locks of "Accesso al desktop locale"): the desired revision grows, and the server sends it to
-- each adopted device at its next connection.
UPDATE "Profile" SET "config" = '{"desktop.wallpaper": "", "desktop.wallpaperLocked": false, "desktop.keyboard": "unmanaged", "desktop.keyboardLocked": false, "desktop.language": "unmanaged", "desktop.timezone": "unmanaged", "desktop.screenOff": "unmanaged", "desktop.screenOffLocked": false, "desktop.screenLock": true, "desktop.suspend": false, "desktop.wifi": "allowed"}'::jsonb || "config";

UPDATE "Device" SET "desiredConfig" = '{"desktop.wallpaper": "", "desktop.wallpaperLocked": false, "desktop.keyboard": "unmanaged", "desktop.keyboardLocked": false, "desktop.language": "unmanaged", "desktop.timezone": "unmanaged", "desktop.screenOff": "unmanaged", "desktop.screenOffLocked": false, "desktop.screenLock": true, "desktop.suspend": false, "desktop.wifi": "allowed"}'::jsonb || "desiredConfig", "desiredRevision" = "desiredRevision" + 1
WHERE jsonb_typeof("desiredConfig") = 'object';

-- Keep a record after the ZIP and its storage segments are removed.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE "ActivityPhotos"
  ADD COLUMN IF NOT EXISTS "archiveDeleteStartedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "archiveDeletedAt" TIMESTAMP(3);
COMMIT;

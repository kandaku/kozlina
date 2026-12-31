BEGIN;
-- Reset only game tables once, before the first password accounts are created.
TRUNCATE TABLE "Session", "Preset", "LobbyPlayer", "Game", "Lobby", "User";
ALTER TABLE "User" ADD COLUMN "nicknameKey" TEXT,
  ADD COLUMN "passwordHash" TEXT,
  ADD COLUMN "isBot" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD CONSTRAINT "account_or_bot" CHECK (
  ("isBot" AND "nicknameKey" IS NULL AND "passwordHash" IS NULL) OR
  (NOT "isBot" AND "nicknameKey" IS NOT NULL AND "passwordHash" IS NOT NULL)
);
CREATE UNIQUE INDEX "User_nicknameKey_key" ON "User" ("nicknameKey");
CREATE TABLE "SigningKey" ("id" TEXT PRIMARY KEY, "secret" BYTEA NOT NULL);
ALTER TABLE "Lobby" ADD COLUMN "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
CREATE INDEX "Lobby_status_lastActivityAt_idx" ON "Lobby" ("status", "lastActivityAt");
COMMIT;

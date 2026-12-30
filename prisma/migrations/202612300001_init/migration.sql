-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Status" AS ENUM ('WAITING', 'PLAYING', 'FINISHED', 'CLOSED');

-- CreateEnum
CREATE TYPE "Visibility" AS ENUM ('PUBLIC', 'UNLISTED', 'PRIVATE');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "nickname" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Lobby" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "status" "Status" NOT NULL DEFAULT 'WAITING',
    "gameMode" TEXT NOT NULL,
    "rulesetId" TEXT NOT NULL,
    "rulesetVersion" INTEGER NOT NULL,
    "settings" JSONB NOT NULL,
    "visibility" "Visibility" NOT NULL,
    "passwordHash" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lobby_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LobbyPlayer" (
    "id" TEXT NOT NULL,
    "lobbyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "seat" INTEGER NOT NULL,
    "isReady" BOOLEAN NOT NULL DEFAULT false,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disconnectedAt" TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LobbyPlayer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Game" (
    "id" TEXT NOT NULL,
    "lobbyId" TEXT NOT NULL,
    "status" "Status" NOT NULL DEFAULT 'PLAYING',
    "gameMode" TEXT NOT NULL,
    "rulesetId" TEXT NOT NULL,
    "rulesetVersion" INTEGER NOT NULL,
    "config" JSONB NOT NULL,
    "state" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "Game_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Lobby_code_key" ON "Lobby"("code");

-- CreateIndex
CREATE INDEX "Lobby_visibility_status_updatedAt_idx" ON "Lobby"("visibility", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "Lobby_hostId_idx" ON "Lobby"("hostId");

-- CreateIndex
CREATE UNIQUE INDEX "LobbyPlayer_userId_key" ON "LobbyPlayer"("userId");

-- CreateIndex
CREATE INDEX "LobbyPlayer_disconnectedAt_idx" ON "LobbyPlayer"("disconnectedAt");

-- CreateIndex
CREATE UNIQUE INDEX "LobbyPlayer_lobbyId_seat_key" ON "LobbyPlayer"("lobbyId", "seat");

-- CreateIndex
CREATE INDEX "Game_lobbyId_createdAt_idx" ON "Game"("lobbyId", "createdAt");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lobby" ADD CONSTRAINT "Lobby_hostId_fkey" FOREIGN KEY ("hostId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LobbyPlayer" ADD CONSTRAINT "LobbyPlayer_lobbyId_fkey" FOREIGN KEY ("lobbyId") REFERENCES "Lobby"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LobbyPlayer" ADD CONSTRAINT "LobbyPlayer_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Game" ADD CONSTRAINT "Game_lobbyId_fkey" FOREIGN KEY ("lobbyId") REFERENCES "Lobby"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "one_active_game" ON "Game" ("lobbyId") WHERE status = 'PLAYING';
ALTER TABLE "LobbyPlayer" ADD CONSTRAINT "valid_seat" CHECK ("seat" >= 0);
ALTER TABLE "Lobby" ADD CONSTRAINT "protected" CHECK ((visibility = 'PRIVATE') = ("passwordHash" IS NOT NULL));
ALTER TABLE "Game" ADD CONSTRAINT "game_status" CHECK (status IN ('PLAYING','FINISHED'));

-- The roster and rules are part of the historical snapshot.
CREATE FUNCTION protect_game_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.config, NEW."gameMode", NEW."rulesetId", NEW."rulesetVersion", NEW."lobbyId")
    IS DISTINCT FROM
    (OLD.config, OLD."gameMode", OLD."rulesetId", OLD."rulesetVersion", OLD."lobbyId") THEN
   RAISE EXCEPTION 'Immutable game configuration';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_game_config BEFORE UPDATE ON "Game"
 FOR EACH ROW EXECUTE FUNCTION protect_game_snapshot();

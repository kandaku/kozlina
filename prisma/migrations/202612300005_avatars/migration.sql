ALTER TABLE "User" ADD COLUMN "avatarId" TEXT, ADD COLUMN "avatar" BYTEA;
CREATE UNIQUE INDEX "User_avatarId_key" ON "User" ("avatarId");

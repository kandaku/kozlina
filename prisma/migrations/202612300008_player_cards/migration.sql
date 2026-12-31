ALTER TABLE "User"
  ADD COLUMN "cardSkin" TEXT NOT NULL DEFAULT 'classic',
  ADD COLUMN "ownedSkins" TEXT[] NOT NULL DEFAULT ARRAY['classic']::TEXT[],
  ADD CONSTRAINT "owned_card_skin" CHECK ("cardSkin" = ANY("ownedSkins"));
ALTER TABLE "Game" ADD COLUMN "cardSkins" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

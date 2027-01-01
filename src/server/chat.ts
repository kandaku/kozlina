import { db, Fault } from "./db";
import type { Hub } from "./realtime";

export async function history(gameId: string, userId: string) {
  const game = await db.game.findFirst({
    where: {
      id: gameId,
      status: "PLAYING",
      lobby: { players: { some: { userId } } },
    },
    select: { messages: { orderBy: { id: "asc" } } },
  });
  if (!game) throw new Fault(403, "Чат доступен только участникам партии");
  return game.messages;
}

export async function postMessage(
  hub: Hub,
  gameId: string,
  userId: string,
  text: string,
) {
  const { ids, row } = await db.$transaction(async (tx) => {
    // Serialize inserts with game completion so cleanup cannot leave late messages.
    const players = await tx.$queryRaw<
      { userId: string }[]
    >`SELECT p."userId" FROM "Game" g
      JOIN "LobbyPlayer" p ON p."lobbyId" = g."lobbyId"
      WHERE g.id = ${gameId} AND g.status = 'PLAYING' AND NOT p."isBot" FOR UPDATE OF g`;
    const ids = players.map((p) => p.userId);
    if (!ids.includes(userId))
      throw new Fault(403, "Чат доступен только участникам партии");
    const row = await tx.chatMessage.create({ data: { gameId, userId, text } });
    return { ids, row };
  });
  hub.chat(ids, { ...row, createdAt: row.createdAt.toISOString() });
  return row;
}

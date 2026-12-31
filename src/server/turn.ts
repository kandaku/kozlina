import type { Prisma } from "@prisma/client";
import { engineFor } from "../game/server";
import { type Room, winReward } from "../shared";

export type TurnUpdate = { rewarded: string[]; views: Map<string, unknown> };

export async function advance(
  tx: Prisma.TransactionClient,
  r: Room,
  id: string,
  manual?: { step: number; action: unknown },
): Promise<TurnUpdate> {
  const gameId = r.gameId!;
  const record = await tx.game.findUniqueOrThrow({
    where: { id: gameId },
    select: { state: true },
  });
  const { state, deadline, winnerIds, views } = engineFor(r).advance(
    r,
    record.state,
    manual && { ...manual, actor: id },
  );
  await tx.game.update({
    where: { id: gameId },
    data: { state, deadline: deadline === null ? null : new Date(deadline) },
  });
  // Persist the final transition and its rewards under the same lobby lock.
  if (!winnerIds.length) return { rewarded: [], views };
  const winners = await tx.user.updateManyAndReturn({
    where: { id: { in: winnerIds }, isBot: false },
    data: { diamonds: { increment: winReward } },
    select: { id: true },
  });
  return { rewarded: winners.map((p) => p.id), views };
}

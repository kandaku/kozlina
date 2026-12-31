import type { Prisma } from "@prisma/client";
import {
  botDelayMs,
  autoPlacementMs,
  dealMs,
  holdMs,
  collectMs,
  drawMs,
} from "../game/timing";
import {
  apply,
  view,
  InvalidMove,
  canIntercept,
  knownPlays,
  type GameState,
  type Move,
  type View,
} from "../game/kozel";
import { rules, type Rules } from "../game/rules";
import { decide } from "../game/bot";
import { type Room, winReward } from "../shared";
import { conflict } from "./db";

type Tx = Prisma.TransactionClient;
export type TurnUpdate = { rewarded: string[]; views: Map<string, View> };

function autoSeat(s: GameState, r: Room, settings: Rules) {
  const intercept = r.players.find(
    (p) => p.isBot && canIntercept(s, settings, p.seat),
  );
  return intercept?.seat ?? s.turn;
}
export function deadline(
  s: GameState,
  r: Room,
  settings = rules.parse(r.settings.rules),
) {
  if (s.phase !== "play" && s.phase !== "choose") return null;
  const acting = autoSeat(s, r, settings);
  const bot = r.players.some((p) => p.seat === acting && p.isBot);
  const delay = bot ? botDelayMs : (r.settings.turnTimeLimit ?? 0) * 1000;
  return delay ? new Date((s.motion?.until ?? Date.now()) + delay) : null;
}
export async function advance(
  tx: Tx,
  r: Room,
  id: string,
  manual?: { step: number; action: Move },
): Promise<TurnUpdate> {
  const automatic = !manual;
  const gameId = r.gameId!;
  const record = await tx.game.findUniqueOrThrow({
    where: { id: gameId },
    select: { state: true },
  });
  const state = record.state as unknown as GameState;
  if (state.phase === "over") conflict("Партия уже завершена");
  if (state.motion && Date.now() < state.motion.until)
    conflict("Дождитесь окончания раздачи или сбора взятки");
  if (manual && state.step !== manual.step)
    conflict("Стол уже изменился. Проверьте ход.");
  const settings = rules.parse(r.settings.rules);
  const actor = automatic ? state.ids[autoSeat(state, r, settings)] : id;
  const timedOut = automatic && !r.players.find((p) => p.id === actor)?.isBot;
  const command =
    manual?.action ??
    (timedOut &&
    settings.shaha &&
    state.trick[0]?.seat === state.turn &&
    (!state.intercepted || state.trick.length === 4)
      ? { type: "finishLead" as const }
      : decide(
          view(state, settings, actor),
          settings,
          state.sides,
          knownPlays(state, actor),
        ));
  const stock = state.stock.length;
  try {
    apply(state, settings, actor, command);
  } catch (e) {
    if (e instanceof InvalidMove) conflict(e.message);
    throw e;
  }
  state.autoSeat = timedOut ? state.ids.indexOf(actor) : null;
  const draw = state.stock.length < stock;
  state.motion =
    command.type === "next"
      ? { kind: "deal", until: Date.now() + dealMs, draw: false }
      : (command.type === "play" ||
            command.type === "bundle" ||
            command.type === "discardOpen" ||
            command.type === "cover") &&
          !state.trick.length
        ? {
            kind: "collect",
            until: Date.now() + holdMs + collectMs + (draw ? drawMs : 0),
            draw,
          }
        : null;
  const partial =
    command.type === "undoDefense" ||
    !!state.defense ||
    command.type === "undoLead" ||
    (command.type === "play" && !!settings.shaha);
  // A manual placement or undo never buys extra thinking time.
  const nextDeadline = partial
    ? automatic
      ? new Date(Date.now() + autoPlacementMs)
      : r.deadline === null
        ? null
        : new Date(r.deadline)
    : deadline(state, r, settings);
  await tx.game.update({
    where: { id: gameId },
    data: { state, deadline: nextDeadline },
  });
  // Only the move that finishes the match pays out, under the lobby row lock.
  const rewarded = await awardWinners(tx, state);
  // Only personal projections leave the turn handler. Never put hands into Room.
  const views = new Map<string, View>();
  for (const p of r.players)
    if (!p.isBot) views.set(p.id, view(state, settings, p.id));
  return { rewarded, views };
}
async function awardWinners(tx: Tx, state: GameState) {
  if (state.phase !== "over" || state.winners.length === state.score.length)
    return [];
  const ids = state.ids.filter((_, seat) =>
    state.winners.includes(state.sides[seat]),
  );
  const winners = await tx.user.updateManyAndReturn({
    where: { id: { in: ids }, isBot: false },
    data: { diamonds: { increment: winReward } },
    select: { id: true },
  });
  return winners.map((p) => p.id);
}

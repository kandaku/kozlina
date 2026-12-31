import type { z } from "zod";
import type { GameConfig, Participant } from "./core";

export class GameConflict extends Error {}
export type Context = Pick<GameConfig, "settings" | "gameMode"> & {
  players: (Participant & { isBot: boolean })[];
  deadline: number | null;
};
type Data = Record<string, z.infer<ReturnType<typeof z.json>>>;
type Command<T> = { actor: string; step: number; action: T };
type Snapshot<S> = { state: S; deadline: number | null };
type Transition<S> = Snapshot<S> & { winnerIds: string[] };

export interface Engine {
  start(context: Context): Snapshot<Data>;
  project(context: Context, stored: unknown, userId: string): Data;
  advance(
    context: Context,
    stored: unknown,
    command?: Command<unknown>,
  ): Transition<Data> & {
    views: Map<string, Data>;
  };
}

// A mode owns both JSON shapes and its action vocabulary. An absent command
// means a scheduled tick. Only a completed transition may trigger a payout.
export function defineEngine<S extends Data, R, A, V extends Data>(mode: {
  rules: z.ZodType<R>;
  action: z.ZodType<A>;
  start(context: Context, rules: R): Snapshot<S>;
  project(state: S, rules: R, userId: string): V;
  step(state: S): number;
  // null while playing, [] for a draw, otherwise the winning participant IDs.
  result(state: S): string[] | null;
  advance(
    context: Context,
    state: S,
    rules: R,
    command?: Command<A>,
  ): Snapshot<S>;
}): Engine {
  return {
    start: (ctx) => mode.start(ctx, mode.rules.parse(ctx.settings.rules)),
    project: (ctx, stored, id) =>
      mode.project(stored as S, mode.rules.parse(ctx.settings.rules), id),
    advance(ctx, stored, command) {
      // Only server-written state of the selected ruleset/version is restored.
      const state = stored as S;
      const rules = mode.rules.parse(ctx.settings.rules);
      const manual = command && {
        ...command,
        action: mode.action.parse(command.action),
      };
      if (mode.result(state) !== null)
        throw new GameConflict("Партия уже завершена");
      if (manual && mode.step(state) !== manual.step)
        throw new GameConflict("Стол уже изменился. Проверьте ход.");
      const next = mode.advance(ctx, state, rules, manual);
      const winners = mode.result(next.state);
      const views = new Map<string, Data>();
      for (const p of ctx.players)
        if (!p.isBot) views.set(p.id, mode.project(next.state, rules, p.id));
      return {
        state: next.state,
        deadline: winners === null ? next.deadline : null,
        winnerIds: [...views.keys()].filter((id) => winners?.includes(id)),
        views,
      };
    },
  };
}

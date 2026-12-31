import { defineEngine, GameConflict, type Context } from "../engine";
import {
  botDelayMs,
  autoPlacementMs,
  dealMs,
  holdMs,
  collectMs,
  drawMs,
} from "./timing";
import {
  apply,
  view,
  initial,
  move,
  canIntercept,
  knownPlays,
  type GameState,
  type Move,
  type View,
} from "./engine";
import { rules, type Rules } from "./rules";
import { decide } from "./bot";
function autoSeat(s: GameState, r: Context, settings: Rules) {
  const intercept = r.players.find(
    (p) => p.isBot && canIntercept(s, settings, p.seat),
  );
  return intercept?.seat ?? s.turn;
}
function deadline(s: GameState, r: Context, settings: Rules) {
  if (s.phase !== "play" && s.phase !== "choose") return null;
  const acting = autoSeat(s, r, settings);
  const bot = r.players.some((p) => p.seat === acting && p.isBot);
  const delay = bot ? botDelayMs : (r.settings.turnTimeLimit ?? 0) * 1000;
  return delay ? (s.motion?.until ?? Date.now()) + delay : null;
}

export const kozelEngine = defineEngine<GameState, Rules, Move, View>({
  rules,
  action: move,
  start(ctx, settings) {
    const state = initial(ctx.players, settings);
    state.motion = { kind: "deal", until: Date.now() + dealMs, draw: false };
    return { state, deadline: deadline(state, ctx, settings) };
  },
  project: view,
  step: (state) => state.step,
  result(state) {
    if (state.phase !== "over") return null;
    if (state.winners.length === state.score.length) return [];
    return state.ids.filter((_, seat) =>
      state.winners.includes(state.sides[seat]),
    );
  },
  advance(r, state, settings, manual) {
    if (state.motion && Date.now() < state.motion.until)
      throw new GameConflict("Дождитесь окончания раздачи или сбора взятки");
    const automatic = !manual;
    const actor = automatic
      ? state.ids[autoSeat(state, r, settings)]
      : manual.actor;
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
    apply(state, settings, actor, command);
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
        ? Date.now() + autoPlacementMs
        : r.deadline
      : deadline(state, r, settings);

    return { state, deadline: nextDeadline };
  },
});

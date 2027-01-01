import { randomInt } from "node:crypto";
import {
  beatsInOrder,
  canPlace,
  fourTrumps,
  revealedTrump,
  sameSuit,
  type Defense,
} from "./shaha";
import type { Motion } from "./timing";
import { z } from "zod";
import type { Participant } from "../core";
import { GameConflict } from "../engine";
import {
  card,
  Card,
  Suit,
  Rules,
  deck,
  suits,
  suit,
  rank,
  comparable,
} from "./rules";

export const move = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("bundle"),
    cards: z.array(card).min(1).max(4),
    response: z.literal("discard"),
  }),
  z.strictObject({ type: z.literal("finishLead") }),
  z.strictObject({ type: z.literal("undoLead") }),
  z.strictObject({ type: z.literal("intercept") }),
  z.strictObject({ type: z.literal("discardOpen"), card }),
  z.strictObject({ type: z.literal("cover"), target: card, card }),
  z.strictObject({ type: z.literal("undoDefense") }),
  z.strictObject({ type: z.literal("play"), card }),
  z.strictObject({ type: z.literal("choose"), trump: z.enum(suits) }),
  z.strictObject({ type: z.literal("next") }),
]);
export type Move = z.infer<typeof move>;
type Play = { seat: number; card: Card; faceDown?: boolean };
type Result = {
  points: number[];
  tricks: number[];
  awards: number[];
  score: number[];
  draw: boolean;
};
type State = {
  // In team play trick is the current target. pile keeps every completed bundle.
  pile?: Play[];
  maskedSides?: number[][];
  defense?: Defense;
  discarding?: boolean;
  intercepted?: boolean;
  drawnCount?: number;
  motion?: Motion | null;
  played?: Card[];
  // Cards hidden from each recipient, retained across tricks for bot memory.
  hidden?: Card[][];
  autoSeat?: number | null;
  ids: string[];
  sides: number[];
  hands: Card[][];
  stock: Card[];
  turn: number;
  first: number;
  trump: Suit | null;
  shown: Card | null;
  phase: "choose" | "play" | "round" | "over";
  trick: Play[];
  last: { plays: Play[]; winner: number; points: number } | null;
  points: number[];
  tricks: number[];
  score: number[];
  history: Result[];
  double: boolean;
  winners: number[];
  step: number;
};
function next(s: State, seat: number, r: Rules) {
  const n = s.ids.length;
  // Seat 1 sits on the right when seat 0 is at the bottom.
  return (seat + (r.clockwise ? -1 : 1) + n) % n;
}
function deal(s: State, r: Rules) {
  delete s.pile;
  delete s.maskedSides;
  delete s.defense;
  delete s.discarding;
  s.intercepted = false;
  s.drawnCount = 0;
  s.played = [];
  s.hidden = s.ids.map(() => []);
  s.autoSeat = null;
  const n = s.ids.length;
  const cards = deck(r.size);
  // For 32 cards at a three-seat table, remove two lowest-value cards before shuffling.
  const excess = cards.length % n;
  if (excess)
    cards
      .sort(
        (a, b) =>
          r.values[rank(a)] - r.values[rank(b)] ||
          Number(r.permanent.includes(a)) - Number(r.permanent.includes(b)) ||
          r.order.indexOf(rank(b)) - r.order.indexOf(rank(a)),
      )
      .splice(0, excess);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  s.shown = r.trump === "bottom" ? cards.at(-1)! : null;
  s.trump =
    r.trump === "bottom"
      ? suit(s.shown!)
      : r.trump === "random"
        ? suits[randomInt(4)]
        : r.trump === "none" || r.trump === "order"
          ? null
          : r.trump;
  s.first =
    r.first === "random" || !s.history.length
      ? randomInt(n)
      : r.first === "winner"
        ? s.last!.winner
        : next(s, s.first, r);
  s.turn = s.first;
  s.phase = r.trump === "order" ? "choose" : "play";
  s.hands = s.ids.map(() => []);
  const count = r.hand || cards.length / n;
  let seat = s.first;
  for (let i = 0; i < count * n; i++) {
    s.hands[seat].push(cards.shift()!);
    seat = next(s, seat, r);
  }
  s.stock = cards;
  if (r.shaha) {
    if (n !== 2 && !(n === 4 && s.sides.every((side, i) => side === i % 2)))
      throw new InvalidMove("Шаха доступна в 1×1 и 2×2");
    s.shown = cards[randomInt(cards.length)];
    s.trump = revealedTrump(s.shown);
  }
  s.points = s.score.map(() => 0);
  s.tricks = s.score.map(() => 0);
  s.trick = [];
  s.last = null;
  return s;
}
export function initial(players: Participant[], rules: Rules): State {
  const ordered = [...players].sort((a, b) => a.seat - b.seat);
  const sides = ordered.map((p) => (p.team === null ? p.seat : p.team - 1));
  return deal(
    {
      ids: ordered.map((p) => p.id),
      sides,
      score: Array(new Set(sides).size).fill(0),
      history: [],
      winners: [],
      step: 0,
      double: false,
      hands: [],
      stock: [],
      turn: 0,
      first: 0,
      trump: null,
      shown: null,
      phase: "play",
      trick: [],
      last: null,
      points: [],
      tricks: [],
    },
    rules,
  );
}
export function stronger(a: Card, b: Card, s: Pick<State, "trump">, r: Rules) {
  const A = comparable(r, a, s.trump),
    B = comparable(r, b, s.trump);
  return A.group === B.group ? A.power > B.power : A.group === "trump";
}
export function best(s: Pick<State, "trump" | "trick">, r: Rules) {
  return s.trick.reduce((a, b) => (stronger(b.card, a.card, s, r) ? b : a));
}
export function legal(
  s: Pick<State, "phase" | "turn" | "trump" | "trick" | "hands" | "sides">,
  r: Rules,
  seat: number,
) {
  if (s.phase !== "play" || seat !== s.turn) return [];
  if (r.shaha) return s.hands[seat];
  const group = (c: Card) => comparable(r, c, s.trump).group;
  const hand = s.hands[seat];
  const trump = (c: Card) => group(c) === "trump";
  if (!s.trick.length)
    return r.noTrumpLead && hand.some((c) => !trump(c))
      ? hand.filter((c) => !trump(c))
      : hand;
  const high = best(s, r);
  const partner = r.protectPartner && s.sides[high.seat] === s.sides[seat];
  const same = hand.filter((c) => group(c) === group(s.trick[0].card));
  let allowed = hand;
  if (r.follow && same.length) allowed = same;
  else if (!partner && r.force && hand.some(trump))
    allowed = hand.filter(trump);
  if (!partner && r.beat) {
    const winning = allowed.filter((c) => stronger(c, high.card, s, r));
    if (winning.length) return winning;
  }
  return allowed;
}
export function finish(s: State, r: Rules) {
  const max = Math.max(...s.points);
  const draw = s.points.filter((v) => v === max).length > 1;
  const bonus = (value: number, tricks: number) =>
    (s.double ? 2 : 1) *
    (tricks === 0 ? r.zero : value <= r.threshold ? r.low : r.base);
  const awards = s.points.map((value, i) => {
    if (r.scoring === "raw") return value;
    if (draw) return 0;
    if (r.shaha)
      return value >= 61
        ? 0
        : s.double
          ? 4
          : value === 0
            ? 6
            : value <= 30
              ? 4
              : 2;
    if (r.scoring === "penalty")
      return value === max ? 0 : bonus(value, s.tricks[i]);
    return value !== max
      ? 0
      : bonus(
          Math.max(...s.points.filter((_, k) => k !== i)),
          s.tricks.reduce((n, t, k) => n + (k === i ? 0 : t), 0),
        );
  });
  s.score = s.score.map((v, i) => v + awards[i]);
  s.history.push({
    points: [...s.points],
    tricks: [...s.tricks],
    score: [...s.score],
    draw,
    awards,
  });
  s.double = draw && r.doubleDraw && r.scoring !== "raw";
  s.phase = Math.max(...s.score) >= r.target ? "over" : "round";
  if (s.phase === "over") {
    const won = (r.scoring === "penalty" ? Math.min : Math.max)(...s.score);
    s.winners = s.score.flatMap((v, i) => (v === won ? [i] : []));
  }
}
export class InvalidMove extends GameConflict {}
function building(s: State) {
  return s.trick[0]?.seat === s.turn;
}
export function canIntercept(s: State, r: Rules, seat: number) {
  return (
    !!r.shaha &&
    s.phase === "play" &&
    !s.intercepted &&
    !s.pile &&
    !building(s) &&
    !s.defense &&
    fourTrumps(s.hands[seat], s.trump) &&
    (s.trick.length ? r.shaha.takeover && seat === s.turn : seat !== s.turn)
  );
}
function reply(
  s: State,
  r: Rules,
  seat: number,
  cards: Card[],
  takes: boolean,
) {
  const hand = s.hands[seat];
  const lead = s.trick.map((p) => p.card);
  if (
    !r.shaha ||
    s.phase !== "play" ||
    s.turn !== seat ||
    building(s) ||
    !lead.length ||
    lead.length !== cards.length ||
    new Set(cards).size !== cards.length ||
    !cards.every((c) => hand.includes(c))
  )
    throw new InvalidMove("Проверьте карты ответа");
  delete s.discarding;
  if (takes && !beatsInOrder(lead, cards, hand, s.trump, r.shaha))
    throw new InvalidMove(
      "Проверьте, какой картой вы бьёте каждую карту захода",
    );
  delete s.defense;
  s.hands[seat] = hand.filter((c) => !cards.includes(c));
  const blind = !takes && !!r.shaha.blindDiscard;
  const response = cards.map((card) =>
    blind ? { card, seat, faceDown: true } : { card, seat },
  );
  const winning = takes ? response : s.trick;
  const pile = s.pile ?? [...s.trick];
  pile.push(...response);
  (s.played ??= []).push(...cards);
  s.step++;
  if (blind) {
    s.hidden ??= s.ids.map(() => []);
    s.hidden.forEach((hidden, i) => {
      if (i !== seat) hidden.push(...cards);
    });
  }
  if (pile.length < cards.length * s.ids.length) {
    s.pile = pile;
    s.trick = winning;
    s.turn = next(s, seat, r);
    return s;
  }
  delete s.pile;
  s.trick = pile;
  const winner = winning[0].seat;
  if (s.ids.length === 4 && pile.some((p) => p.faceDown)) {
    s.maskedSides ??= s.ids.map(() => []);
    s.maskedSides.forEach((masked, i) => {
      const side = s.sides[winner];
      if (
        !masked.includes(side) &&
        pile.some((p) => p.faceDown && p.seat !== i)
      )
        masked.push(side);
    });
  }
  return resolveTrick(s, r, winner);
}
export function apply(s: State, r: Rules, id: string, action: Move) {
  const seat = s.ids.indexOf(id);
  if (seat < 0) throw new InvalidMove("Вы не участвуете в партии");
  if (action.type === "next") {
    if (s.phase !== "round") throw new InvalidMove("Раздача недоступна");
    s.step++;
    return deal(s, r);
  }
  if (action.type === "intercept") {
    if (!canIntercept(s, r, seat))
      throw new InvalidMove("Сейчас нельзя перехватить ход");
    for (const p of s.trick) s.hands[p.seat].push(p.card);
    if (s.trick.length) s.played?.splice(-s.trick.length);
    s.trick = [];
    s.turn = seat;
    s.intercepted = true;
    s.step++;
    return s;
  }
  if (
    action.type === "finishLead" ||
    action.type === "undoLead" ||
    (r.shaha && action.type === "play")
  ) {
    if (
      !r.shaha ||
      s.phase !== "play" ||
      seat !== s.turn ||
      (s.trick.length && !building(s))
    )
      throw new InvalidMove("Сейчас нельзя заходить");
    if (action.type === "play") {
      const hand = s.hands[seat];
      if (
        !hand.includes(action.card) ||
        !sameSuit([...s.trick.map((p) => p.card), action.card])
      )
        throw new InvalidMove("Добавьте карту той же масти или шаху");
      hand.splice(hand.indexOf(action.card), 1);
      s.trick.push({ seat, card: action.card });
      (s.played ??= []).push(action.card);
    } else {
      if (!s.trick.length) throw new InvalidMove("Сначала положите карту");
      if (action.type === "undoLead") {
        s.hands[seat].push(s.trick.pop()!.card);
        s.played?.pop();
      } else {
        if (s.intercepted && s.trick.length !== 4)
          throw new InvalidMove("Для перехвата нужны все четыре козыря");
        s.turn = next(s, seat, r);
      }
    }
    s.step++;
    return s;
  }
  if (
    action.type === "cover" ||
    action.type === "undoDefense" ||
    action.type === "discardOpen"
  ) {
    if (
      !r.shaha ||
      s.phase !== "play" ||
      seat !== s.turn ||
      !s.trick.length ||
      building(s)
    )
      throw new InvalidMove("Сейчас нельзя защищаться");
    if (action.type === "undoDefense") {
      if (!s.defense) throw new InvalidMove("Нет выложенных карт");
      delete s.defense;
      delete s.discarding;
      s.step++;
      return s;
    }
    const lead = s.trick.map((p) => p.card);
    if (action.type === "discardOpen") {
      const used = Object.values(s.defense ?? {});
      if (
        r.shaha.blindDiscard ||
        (s.defense && !s.discarding) ||
        !s.hands[seat].includes(action.card) ||
        used.includes(action.card)
      )
        throw new InvalidMove("Сейчас нельзя сбросить карту");
      const next: Defense = { ...s.defense, [lead[used.length]]: action.card };
      if (used.length + 1 === lead.length)
        return reply(
          s,
          r,
          seat,
          lead.map((c) => next[c]!),
          false,
        );
      s.defense = next;
      s.discarding = true;
      s.step++;
      return s;
    }
    if (
      s.discarding ||
      !canPlace(
        lead,
        s.defense ?? {},
        action.target,
        action.card,
        s.hands[seat],
        s.trump,
        r.shaha,
      )
    )
      throw new InvalidMove("Нельзя побить эту карту");
    // Keep the original hand until the last cover so cancellation and suit checks use the same cards.
    const next: Defense = { ...s.defense, [action.target]: action.card };
    if (lead.every((c) => next[c]))
      return reply(
        s,
        r,
        seat,
        lead.map((c) => next[c]!),
        true,
      );
    s.defense = next;
    s.step++;
    return s;
  }
  if (s.defense) throw new InvalidMove("Сначала отмените защиту");
  if (action.type === "bundle") {
    if (!r.shaha?.blindDiscard || action.response !== "discard")
      throw new InvalidMove("Сбрасывайте карты по одной");
    return reply(s, r, seat, action.cards, false);
  }
  if (seat !== s.turn) throw new InvalidMove("Сейчас ход другого игрока");
  if (action.type === "choose") {
    if (s.phase !== "choose") throw new InvalidMove("Козырь уже определён");
    s.trump = action.trump;
    s.phase = "play";
    s.step++;
    return s;
  }
  if (!legal(s, r, seat).includes(action.card))
    throw new InvalidMove("Этой картой нельзя ходить");
  s.step++;
  s.hands[seat].splice(s.hands[seat].indexOf(action.card), 1);
  (s.played ??= []).push(action.card);
  s.trick.push({ seat, card: action.card });
  s.turn = next(s, seat, r);
  if (s.trick.length < s.ids.length) return s;
  return resolveTrick(s, r, best(s, r).seat);
}
function resolveTrick(s: State, r: Rules, winner: number) {
  s.intercepted = false;
  s.turn = winner;
  s.drawnCount = 0;
  while (s.stock.length && s.hands[winner].length < r.hand) {
    s.drawnCount++;
    let who = winner;
    for (let i = 0; i < s.ids.length; i++) {
      s.hands[who].push(s.stock.shift()!);
      who = next(s, who, r);
    }
  }
  const ended = !s.hands[winner].length;
  const points = s.trick.reduce(
    (n, p) => n + r.values[rank(p.card)],
    ended ? r.last : 0,
  );
  s.points[s.sides[winner]] += points;
  s.tricks[s.sides[winner]]++;
  s.last = { plays: s.trick, winner, points };
  s.trick = [];
  if (ended) finish(s, r);
  return s;
}
export function knownPlays(s: State, id: string) {
  const hidden = s.hidden?.[s.ids.indexOf(id)];
  return (s.played ?? []).filter((c) => !hidden?.includes(c));
}
export function view(s: State, r: Rules, id: string) {
  const seat = s.ids.indexOf(id);
  if (seat < 0) throw new InvalidMove("Нет доступа");
  const {
    phase,
    turn,
    trick,
    last,
    trump,
    shown,
    points,
    tricks,
    score,
    history,
    winners,
    step,
    double,
  } = s;
  const hidden = s.hidden?.[seat] ?? [];
  // Old duel snapshots do not have per-card discard markers.
  const blind =
    s.ids.length === 2 &&
    !!r.shaha?.blindDiscard &&
    last?.plays[0].seat === last?.winner;
  const faceDown = (p: Play) =>
    !!p.faceDown || (blind && p.seat !== last?.winner);
  const conceal = last?.plays.some((p) => faceDown(p) && p.seat !== seat);
  const masked =
    s.maskedSides?.[seat] ??
    (s.ids.length === 2 && hidden.length ? [seat] : []);
  return {
    phase,
    turn,
    trick,
    previous:
      s.pile
        ?.filter((p) => p.seat !== trick[0]?.seat)
        .map((p) => ({ seat: p.seat, card: p.faceDown ? null : p.card })) ?? [],
    defense: s.defense ?? {},
    building: !!r.shaha && building(s),
    discarding: !!s.discarding,
    last: last && {
      winner: last.winner,
      points: conceal ? null : last.points,
      plays: last.plays.map((p) => ({
        seat: p.seat,
        card: faceDown(p) && p.seat !== seat ? null : p.card,
        faceDown: faceDown(p),
      })),
    },
    trump,
    shown,
    points: points.map((value, i) =>
      phase === "play" && masked.includes(i) ? null : value,
    ),
    tricks,
    score,
    history,
    winners,
    step,
    double,
    seat,
    motion: s.motion ?? null,
    drawn: s.motion?.draw ? s.hands[seat].slice(-(s.drawnCount ?? 1)) : [],
    canIntercept: canIntercept(s, r, seat),
    intercepted: !!s.intercepted,
    counts: s.hands.map(
      (h, i) =>
        h.length - (i === turn ? Object.keys(s.defense ?? {}).length : 0),
    ),
    autoSeat: s.autoSeat ?? null,
    stock: s.stock.length,
    hand: s.hands[seat],
    allowed: legal(s, r, seat),
  };
}
export type View = ReturnType<typeof view>;
export type GameState = State;

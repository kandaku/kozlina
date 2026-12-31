import { z } from "zod";
export const suits = ["♣", "♠", "♥", "♦"] as const;
export const ranks = ["Т", "10", "К", "Д", "В", "9", "8", "7", "6"] as const;
export type Suit = (typeof suits)[number];
export type Rank = (typeof ranks)[number];
export type Card = `${Rank}${Suit}`;
export function deck(size: number): Card[] {
  return suits.flatMap((s) =>
    ranks.slice(0, size / 4).map((r) => `${r}${s}` as Card),
  );
}
export const rank = (c: Card) => c.slice(0, -1) as Rank;
export const suit = (c: Card) => c.at(-1) as Suit;
export const card = z.enum(deck(36));
const points = z.number().int().min(0).max(100);
const award = z.number().int().min(1).max(100);
export const variantName = z
  .string()
  .trim()
  .min(1)
  .max(36)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u);
export const rules = z
  .strictObject({
    shaha: z
      .strictObject({
        sweep: z.boolean(),
        takeover: z.boolean(),
        fill: z.boolean(),
        blindDiscard: z.boolean().optional(),
      })
      .optional(),
    name: variantName,
    size: z.union([z.literal(24), z.literal(32), z.literal(36)]),
    hand: z.number().int().min(0).max(6),
    trump: z.enum([...suits, "random", "order", "none", "bottom"]),
    permanent: z.array(card).max(36),
    order: z.array(z.enum(ranks)).length(9),
    follow: z.boolean(),
    force: z.boolean(),
    beat: z.boolean(),
    protectPartner: z.boolean(),
    noTrumpLead: z.boolean(),
    clockwise: z.boolean(),
    first: z.enum(["rotate", "random", "winner"]),
    values: z.record(z.enum(ranks), points),
    last: points,
    scoring: z.enum(["wins", "penalty", "raw"]),
    target: z.number().int().min(1).max(9999),
    base: award,
    low: award,
    zero: award,
    threshold: points,
    doubleDraw: z.boolean(),
  })
  .refine(
    (r) =>
      (!r.shaha || matchesShaha(r)) &&
      new Set(r.order).size === 9 &&
      r.order
        .slice(0, r.size / 4)
        .every((v) => deck(r.size).includes(`${v}♣`)) &&
      new Set(r.permanent).size === r.permanent.length &&
      r.permanent.every((c) => deck(r.size).includes(c)) &&
      (!r.force || r.follow) &&
      (r.last > 0 || deck(r.size).some((c) => r.values[rank(c)] > 0)),
  );
export type Rules = z.infer<typeof rules>;
const classic: Rules = {
  name: "Дама треф",
  size: 36,
  hand: 0,
  trump: "♣",
  permanent: ["Д♣", "Д♠", "Д♥", "Д♦", "В♣", "В♠", "В♥", "В♦"],
  order: [...ranks],
  follow: true,
  force: false,
  beat: false,
  protectPartner: false,
  noTrumpLead: false,
  clockwise: true,
  first: "rotate",
  values: { Т: 11, "10": 10, К: 4, Д: 3, В: 2, "9": 0, "8": 0, "7": 0, "6": 0 },
  last: 0,
  scoring: "wins",
  target: 12,
  base: 2,
  low: 4,
  zero: 6,
  threshold: 30,
  doubleDraw: true,
};
export const shaha: Rules = {
  ...classic,
  name: "Козёл с шахой",
  shaha: { sweep: false, takeover: false, fill: true, blindDiscard: true },
  hand: 4,
  trump: "random",
  permanent: ["6♠"],
  scoring: "penalty",
  force: true,
  beat: true,
};
function matchesShaha(r: Record<string, unknown>): boolean {
  return Object.entries(shaha).every(
    ([key, v]) =>
      key === "name" ||
      key === "shaha" ||
      (key === "values"
        ? ranks.every(
            (rank) =>
              (r.values as Rules["values"])[rank] === shaha.values[rank],
          )
        : Array.isArray(v)
          ? v.join() === (r[key] as string[]).join()
          : v === r[key]),
  );
}
export const presets: Rules[] = [
  classic,
  {
    ...classic,
    name: "Семёрка треф",
    size: 32,
    permanent: ["7♣", ...classic.permanent],
    scoring: "penalty",
    low: 2,
    zero: 2,
    doubleDraw: false,
  },
  { ...classic, name: "С заказом", trump: "order", size: 32, target: 6 },
  {
    ...classic,
    name: "С добором",
    hand: 4,
    size: 32,
    permanent: ["7♣", ...classic.permanent],
    scoring: "penalty",
    low: 2,
    zero: 2,
    doubleDraw: false,
  },
];
export const trumps = {
  "♣": "Трефы ♣",
  "♠": "Пики ♠",
  "♥": "Червы ♥",
  "♦": "Бубны ♦",
  random: "Случайная масть",
  order: "Выбор первого игрока",
  none: "Без козырной масти",
  bottom: "По нижней карте",
};
export const scores = {
  wins: "Баллы победителю",
  penalty: "Штрафы проигравшим",
  raw: "Сумма очков за карты",
};
export const leads = {
  rotate: "По очереди",
  random: "Случайный игрок",
  winner: "Взявший последнюю взятку",
};
export function comparable(r: Rules, c: Card, trump: Suit | null) {
  const index = r.permanent.indexOf(c);
  return {
    group: index >= 0 || suit(c) === trump ? "trump" : suit(c),
    power: index >= 0 ? 100 - index : 10 - r.order.indexOf(rank(c)),
  };
}

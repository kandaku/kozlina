import { Card, Rules, Suit, rank, suit, ranks } from "./rules";
export const wild: Card = "6♠";
export function fourTrumps(hand: Card[], trump: Suit | null) {
  return (
    hand.length === 4 && hand.every((c) => c === wild || suit(c) === trump)
  );
}
export function sameSuit(cards: Card[]) {
  return new Set(cards.filter((c) => c !== wild).map(suit)).size <= 1;
}
export type Defense = Partial<Record<Card, Card>>;
export function canPlace(
  lead: Card[],
  placed: Defense,
  target: Card,
  card: Card,
  hand: Card[],
  trump: Suit | null,
  options: NonNullable<Rules["shaha"]>,
) {
  const used = Object.values(placed);
  if (
    !lead.includes(target) ||
    lead.includes(wild) ||
    placed[target] ||
    !hand.includes(card) ||
    used.includes(card)
  )
    return false;
  if (options.sweep && (card === wild || used.includes(wild))) return true;
  const color = suit(target);
  if (card === wild) {
    const trumps = used.filter((c) => suit(c) !== color);
    return (
      !trumps.length ||
      hand.filter((c) => suit(c) === color && c !== wild).length +
        trumps.length <
        lead.length
    );
  }
  if (suit(card) === color)
    return ranks.indexOf(rank(card)) < ranks.indexOf(rank(target));
  if (suit(card) !== trump) return false;
  const matching = hand.filter((c) => c !== wild && suit(c) === color);
  return (
    !matching.length ||
    (options.fill &&
      matching.length <=
        lead.length -
          used.filter((c) => suit(c) !== color || c === wild).length -
          1)
  );
}
// Replies are stored in the same order as the cards they cover.
export function beatsInOrder(
  lead: Card[],
  reply: Card[],
  hand: Card[],
  trump: Suit | null,
  options: NonNullable<Rules["shaha"]>,
) {
  if (!covers(lead, reply, hand, trump, options)) return false;
  if (options.sweep && reply.includes(wild)) return true;
  return reply.every((c, i) =>
    canPlace(lead, {}, lead[i], c, hand, trump, options),
  );
}
export function orderReply(
  lead: Card[],
  reply: Card[],
  hand: Card[],
  trump: Suit | null,
  options: NonNullable<Rules["shaha"]>,
  placed: Defense = {},
) {
  if (!covers(lead, reply, hand, trump, options)) return null;
  const remaining = [...reply];
  function pair(cards: Card[]): Card[] | null {
    if (cards.length === lead.length)
      return beatsInOrder(lead, cards, hand, trump, options) ? cards : null;
    for (const c of remaining) {
      const fixed = placed[lead[cards.length]];
      if (cards.includes(c) || (fixed && fixed !== c)) continue;
      const result = pair([...cards, c]);
      if (result) return result;
    }
    return null;
  }
  return pair([]);
}
// Pair the strongest ordinary attackers with the strongest available covers.
export function covers(
  lead: Card[],
  reply: Card[],
  hand: Card[],
  trump: Suit | null,
  options: NonNullable<Rules["shaha"]>,
) {
  if (!lead.length || reply.length !== lead.length || lead.includes(wild))
    return false;
  if (options.sweep && reply.includes(wild)) return true;
  const color = suit(lead[0]);
  const matching = (c: Card) => c !== wild && suit(c) === color;
  const held = hand.filter(matching).length;
  const suited = reply.filter(matching);
  const usedTrumps = reply.filter((c) => c !== wild && !matching(c));
  if (usedTrumps.some((c) => suit(c) !== trump)) return false;
  if (usedTrumps.length && held && (!options.fill || suited.length < held))
    return false;
  const order = (a: Card, b: Card) =>
    ranks.indexOf(rank(a)) - ranks.indexOf(rank(b));
  const targets = [...lead].sort(order).slice(lead.length - suited.length);
  return suited.sort(order).every((c, i) => order(c, targets[i]) < 0);
}
export function groups(hand: Card[], size?: number) {
  const choices: Card[][] = [];
  for (let mask = 1; mask < 1 << hand.length; mask++) {
    const cards = hand.filter((_, i) => mask & (1 << i));
    if (size ? cards.length === size : sameSuit(cards)) choices.push(cards);
  }
  return choices;
}

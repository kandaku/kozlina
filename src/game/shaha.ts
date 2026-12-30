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

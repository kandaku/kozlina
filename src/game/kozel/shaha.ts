import { Card, Rules, Suit, rank, suit, ranks } from "./rules";
export const wild: Card = "6♠";
export function revealedTrump(card: Card) {
  return card === wild ? null : suit(card);
}
export function fourTrumps(hand: Card[], trump: Suit | null) {
  return (
    hand.length === 4 && hand.every((c) => c === wild || suit(c) === trump)
  );
}
export function sameSuit(cards: Card[]) {
  return new Set(cards.filter((c) => c !== wild).map(suit)).size <= 1;
}
export type Defense = Partial<Record<Card, Card>>;
const order = (a: Card, b: Card) =>
  ranks.indexOf(rank(a)) - ranks.indexOf(rank(b));

// Each suited card can cover only one target. Save stronger cards for harder targets.
function suitedCapacity(targets: Card[], cards: Card[]) {
  const pending = [...targets].sort(order);
  let count = 0;
  for (const card of [...cards].sort(order).reverse()) {
    if (!pending.length) break;
    if (order(card, pending[pending.length - 1]) < 0) {
      pending.pop();
      count++;
    }
  }
  return count;
}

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
  const matching = (c: Card) => c !== wild && suit(c) === color;
  if (matching(card)) return order(card, target) < 0;
  if (card === wild) {
    if (!used.some((c) => !matching(c))) return true;
  } else if (suit(card) !== trump) return false;
  const suited = hand.filter(matching);
  if (!suited.length) return true;
  if (!options.fill) return false;
  const remaining = lead.filter((c) => c !== target && !placed[c]);
  const available = suited.filter((c) => !used.includes(c));
  return (
    used.filter(matching).length + suitedCapacity(remaining, available) >=
    suitedCapacity(lead, suited)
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
  const suited = reply.filter(matching);
  const usedTrumps = reply.filter((c) => c !== wild && !matching(c));
  if (usedTrumps.some((c) => suit(c) !== trump)) return false;
  if (usedTrumps.length) {
    const held = hand.filter(matching);
    if (
      options.fill
        ? suited.length < suitedCapacity(lead, held)
        : held.length > 0
    )
      return false;
  }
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

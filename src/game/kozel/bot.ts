import { best, legal, stronger, type Move, type View } from "./engine";
import { Card, Rules, Suit, comparable, deck, rank, suits } from "./rules";
import { groups, covers, wild, orderReply } from "./shaha";

// Only public plays, team assignments and the acting player's own projection are available.
export function decide(
  g: View,
  r: Rules,
  sides: number[],
  played: Card[],
): Move {
  const cost = (c: Card) => r.values[rank(c)];
  const strength = (c: Card, trump: Suit | null) => {
    const { group, power } = comparable(r, c, trump);
    return (
      (group === "trump" ? 12 : 0) + (power > 10 ? 10 + power / 10 : power)
    );
  };
  if (r.shaha) {
    if (g.canIntercept) return { type: "intercept" };
    const table = g.trick.map((p) => p.card);
    const opening = g.building ? table : [];
    const lead = g.building ? [] : table;
    if (!lead.length && g.intercepted)
      return g.hand.length
        ? { type: "play", card: g.hand[0] }
        : { type: "finishLead" };
    const choices = groups([...opening, ...g.hand], lead.length).filter(
      (group) => opening.every((c) => group.includes(c)),
    );
    const unseen = deck(36).filter(
      (c) => !played.includes(c) && !g.hand.includes(c),
    );
    const rival = sides.findIndex((side) => side !== sides[g.seat]);
    const partnerAhead =
      lead.length > 0 &&
      sides[g.trick[0].seat] === sides[g.seat] &&
      !Object.keys(g.defense).length;
    const samples = lead.length
      ? []
      : Array.from({ length: 48 }, () => {
          const pool = [...unseen];
          return Array.from(
            { length: g.counts[rival] },
            () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0],
          );
        });
    const options = r.shaha;
    const answer = (cards: Card[]) =>
      orderReply(lead, cards, g.hand, g.trump, options, g.defense);
    function evaluate(cards: Card[]) {
      const value = cards.reduce((sum, c) => sum + cost(c), 0);
      const expense = cards.reduce((sum, c) => sum + strength(c, g.trump), 0);
      if (partnerAhead) return value - expense * 0.3;
      if (lead.length)
        return answer(cards)
          ? 100 + value - expense * 0.3
          : -value - expense * 0.25;
      const wins =
        samples.filter(
          (hand) =>
            !groups(hand, cards.length).some((reply) =>
              covers(cards, reply, hand, g.trump, options),
            ),
        ).length / samples.length;
      return (
        (wins * 2 - 1) * (value + cards.length * 3) -
        expense * 0.13 -
        (cards.includes(wild) && cards.length === 1 ? 6 : 0)
      );
    }
    const scored = choices.map((cards) => ({ cards, score: evaluate(cards) }));
    const cards = scored.reduce((a, b) => (a.score > b.score ? a : b)).cards;
    if (!lead.length) {
      const card = cards.find((c) => !opening.includes(c));
      return card ? { type: "play", card } : { type: "finishLead" };
    }
    if (g.discarding) {
      const remaining = g.hand.filter(
        (c) => !Object.values(g.defense).includes(c),
      );
      return {
        type: "discardOpen",
        card: remaining.sort((a, b) => cost(a) - cost(b))[0],
      };
    }
    const defense = partnerAhead ? null : answer(cards);
    if (!defense)
      return Object.keys(g.defense).length
        ? { type: "undoDefense" }
        : options.blindDiscard
          ? { type: "bundle", cards, response: "discard" }
          : { type: "discardOpen", card: cards[0] };
    // A sweeping six must be visible before any off-suit cards are placed.
    const sweep = options.sweep ? defense.indexOf(wild) : -1;
    const i =
      sweep >= 0 && !g.defense[lead[sweep]]
        ? sweep
        : lead.findIndex((c) => !g.defense[c]);
    return { type: "cover", target: lead[i], card: defense[i] };
  }
  if (g.phase === "choose") {
    const value = (t: Suit) =>
      g.hand.reduce(
        (v, c) =>
          v +
          (comparable(r, c, t).group === "trump"
            ? strength(c, t) + cost(c)
            : 0),
        0,
      );
    return {
      type: "choose",
      trump: suits.reduce((a, b) => (value(a) > value(b) ? a : b)),
    };
  }
  if (g.allowed.length === 1) return { type: "play", card: g.allowed[0] };
  const n = sides.length;
  const unseen = deck(r.size).filter(
    (c) => !played.includes(c) && !g.hand.includes(c),
  );
  const scores = g.allowed.map(() => 0);
  const trials = g.trick.length === n - 1 ? 1 : 40;
  for (let sample = 0; sample < trials; sample++) {
    // Compare candidates against identical sampled hands, never the real deal.
    const pool = [...unseen];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const hands = g.counts.map((count, i) =>
      i === g.seat ? g.hand : pool.splice(0, count),
    );
    g.allowed.forEach((card, index) => {
      const trick = [...g.trick, { seat: g.seat, card }];
      let turn = g.seat;
      while (trick.length < n) {
        turn = (turn + n + (r.clockwise ? -1 : 1)) % n;
        const board = { ...g, turn, trick, hands, sides };
        const top = best(board, r);
        const ally = sides[top.seat] === sides[turn];
        const utility = (c: Card) => {
          const win = stronger(c, top.card, g, r);
          return (
            (win && !ally ? 100 : 0) +
            (ally || win ? 1 : -1) * cost(c) -
            strength(c, g.trump) * 0.35
          );
        };
        const reply = legal(board, r, turn).reduce((a, b) =>
          utility(a) > utility(b) ? a : b,
        );
        trick.push({ seat: turn, card: reply });
      }
      const ours =
        sides[best({ trick, trump: g.trump }, r).seat] === sides[g.seat];
      const value = trick.reduce((v, p) => v + cost(p.card), 2);
      scores[index] += (ours ? value : -value) - strength(card, g.trump) * 0.25;
    });
  }
  return { type: "play", card: g.allowed[scores.indexOf(Math.max(...scores))] };
}

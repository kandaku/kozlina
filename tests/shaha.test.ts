import { test } from "node:test";
import assert from "node:assert/strict";
import {
  apply,
  initial,
  view,
  finish,
  InvalidMove,
  knownPlays,
} from "../src/game/kozel/engine";
import { Card, deck, rules, shaha, suit } from "../src/game/kozel/rules";
import {
  revealedTrump,
  fourTrumps,
  covers,
  canPlace,
  orderReply,
} from "../src/game/kozel/shaha";
import { decide } from "../src/game/kozel/bot";
import { config } from "../src/game/core";

function attack(s: ReturnType<typeof start>, cards: Card[], r = shaha) {
  for (const card of cards) apply(s, r, "0", { type: "play", card });
  apply(s, r, "0", { type: "finishLead" });
}
test("Заход виден по одной карте, ответ только после подтверждения", () => {
  const s = start();
  s.hands = [
    ["6♠", "9♦", "8♦", "К♥"],
    ["Т♦", "К♦", "7♣", "8♣"],
  ];
  const finish = () => apply(s, shaha, "0", { type: "finishLead" });
  assert.throws(finish, InvalidMove);
  apply(s, shaha, "0", { type: "play", card: "6♠" });
  apply(s, shaha, "0", { type: "play", card: "9♦" });
  const other = view(s, shaha, "1");
  assert(other.building);
  assert.deepEqual(
    other.trick.map((p) => p.card),
    ["6♠", "9♦"],
  );
  assert.equal(s.turn, 0);
  assert.throws(
    () => apply(s, shaha, "0", { type: "play", card: "К♥" }),
    InvalidMove,
  );
  assert.throws(
    () => apply(s, shaha, "1", { type: "cover", target: "9♦", card: "Т♦" }),
    InvalidMove,
  );
  assert.throws(
    () =>
      apply(s, shaha, "1", {
        type: "bundle",
        cards: ["Т♦", "К♦"],
        response: "discard",
      }),
    InvalidMove,
  );
  apply(s, shaha, "0", { type: "undoLead" });
  assert.deepEqual(s.played, ["6♠"]);
  assert(s.hands[0].includes("9♦"));
  finish();
  assert.equal(s.turn, 1);
  assert(!view(s, shaha, "1").building);
  assert.throws(() => apply(s, shaha, "0", { type: "undoLead" }), InvalidMove);
});
const opts = shaha.shaha!;
test("По умолчанию ход длится минуту и шаха защищает одну карту", () => {
  const game = { rulesetId: "kozel", rulesetVersion: 1, gameMode: "DUEL" };
  const settings = (turnTimeLimit?: number | null) =>
    config.parse({ ...game, settings: { rules: shaha, turnTimeLimit } })
      .settings;
  assert.equal(settings().turnTimeLimit, 60);
  assert.equal(settings(null).turnTimeLimit, null);
  assert.equal(settings(30).turnTimeLimit, 30);
  assert.equal(opts.sweep, false);
  const s = start();
  s.hands = [
    ["Т♦", "К♦"],
    ["6♠", "7♥"],
  ];
  s.trump = "♣";
  attack(s, ["Т♦", "К♦"]);
  apply(s, shaha, "1", { type: "cover", target: "Т♦", card: "6♠" });
  const weak = { type: "cover", target: "К♦", card: "7♥" } as const;
  assert.throws(() => apply(s, shaha, "1", weak), InvalidMove);
  const saved = rules.parse({ ...shaha, shaha: { ...opts, sweep: true } });
  apply(s, saved, "1", weak);
  assert.equal(s.last?.winner, 1);
});
function start() {
  const s = initial(
    [0, 1].map((seat) => ({
      seat,
      id: String(seat),
      team: null,
      nickname: "Игрок " + seat,
    })),
    shaha,
  );
  s.turn = 0;
  return s;
}
test("Шаха — 4+4, открытая карта среди 28 и 120 очков", () => {
  const s = start();
  assert.equal(s.stock.length, 28);
  assert(s.stock.includes(s.shown!));
  assert.equal(s.trump, s.shown === "6♠" ? null : suit(s.shown!));
  assert.deepEqual(
    s.hands.map((h) => h.length),
    [4, 4],
  );
  assert.deepEqual([...s.hands.flat(), ...s.stock].sort(), deck(36).sort());
  assert(rules.safeParse(shaha).success);
  assert(
    !config.safeParse({
      rulesetId: "kozel",
      rulesetVersion: 1,
      gameMode: "FREE_FOR_ALL_4",
      settings: { rules: shaha },
    }).success,
  );
});
test("Открытая шаха отменяет козырную масть, остальные пики дают козырь", () => {
  const trump = revealedTrump("6♠");
  assert.equal(trump, null);
  for (const card of deck(36))
    if (card !== "6♠") assert.equal(revealedTrump(card), suit(card));
  assert(!fourTrumps(["6♠", "7♠", "8♠", "9♠"], trump));
  const s = start();
  s.shown = "6♠";
  s.trump = trump;
  s.hands = [
    ["Д♦", "7♥"],
    ["Т♠", "6♠"],
  ];
  attack(s, ["Д♦"]);
  assert.throws(
    () => apply(s, shaha, "1", { type: "cover", target: "Д♦", card: "Т♠" }),
    InvalidMove,
  );
  apply(s, shaha, "1", { type: "cover", target: "Д♦", card: "6♠" });
  assert.equal(s.last?.winner, 1);
});
test("Три бубны и шаха против четырёх карт, добор с победителя", () => {
  const s = start();
  s.hands = [
    ["7♦", "8♦", "9♦", "6♠"],
    ["Т♦", "10♦", "Д♦", "К♦"],
  ];
  const top = s.stock.slice(0, 8);
  const discard = (cards: Card[]) =>
    apply(s, shaha, "1", { type: "bundle", cards, response: "discard" });
  attack(s, [...s.hands[0]]);
  assert.throws(() => discard(["К♦"]), InvalidMove);
  assert.throws(() => discard(["К♦", "К♦", "К♦", "К♦"]), InvalidMove);
  discard([...s.hands[1]]);
  assert.equal(s.last!.plays.length, 8);
  assert.equal(s.last!.winner, 0);
  assert.equal(s.turn, 0);
  assert.equal(s.stock.length, 20);
  assert.deepEqual(s.points, [28, 0]);
  assert.deepEqual(
    s.hands[0],
    top.filter((_, i) => !(i % 2)),
  );
});
test("Сопоставление без привязки к порядку, козыри и шаха в ответе", () => {
  const lead: Card[] = ["9♦", "7♦", "К♦"];
  const wins = (a: Card[], opt = opts, hand = a) =>
    covers(lead, a, hand, "♣", opt);
  assert(wins(["Т♦", "8♦", "В♦"]));
  assert(!wins(["Т♦", "8♦", "6♦"]));
  assert(wins(["8♦", "В♦", "6♣"]));
  assert(!wins(["8♦", "В♦", "6♣"], { ...opts, fill: false }));
  assert(wins(["8♦", "В♦", "6♣"], opts, ["8♦", "В♦", "6♣", "6♦"]));
  assert(wins(["8♣", "В♣", "6♣"], { ...opts, fill: false }));
  assert(!wins(["6♠", "6♥", "7♥"]));
  assert(wins(["6♠", "6♥", "7♥"], { ...opts, sweep: true }));
  assert(wins(["6♠", "8♦", "В♦"]));
});
test("Слабый В♦ не мешает побить Д♦ и К♦ двумя козырями", () => {
  const s = start();
  s.trump = "♠";
  const lead: Card[] = ["Д♦", "К♦"];
  const hand: Card[] = ["Т♠", "К♠", "Д♣", "В♦"];
  s.hands = [["Д♦", "К♦", "7♣", "8♣"], hand];
  attack(s, lead);
  assert(covers(["Д♦"], ["К♠"], hand, "♠", opts));
  assert(!covers(lead, ["К♠", "Т♠"], hand, "♠", { ...opts, fill: false }));
  assert(orderReply(lead, ["К♠", "Т♠"], hand, "♠", opts));
  apply(s, shaha, "1", { type: "cover", target: "К♦", card: "Т♠" });
  assert(canPlace(lead, s.defense!, "Д♦", "К♠", hand, "♠", opts));
  assert(!canPlace(lead, s.defense!, "Д♦", "В♦", hand, "♠", opts));
  apply(s, shaha, "1", { type: "cover", target: "Д♦", card: "К♠" });
  assert.equal(s.last!.winner, 1);
  assert(s.hands[1].includes("В♦"));
});
test("Козырь не заменяет подходящую карту масти, порядок выкладки свободный", () => {
  const lead: Card[] = ["Д♦", "Т♦"];
  const hand: Card[] = ["К♦", "В♦", "7♠", "8♠"];
  assert(!canPlace(lead, {}, "Д♦", "7♠", hand, "♠", opts));
  assert(canPlace(lead, {}, "Т♦", "7♠", hand, "♠", opts));
  assert(!covers(lead, ["7♠", "8♠"], hand, "♠", opts));
  assert(covers(lead, ["К♦", "7♠"], hand, "♠", opts));
  assert(!covers(["Д♦"], ["7♠"], hand, "♠", opts));
});
test("Защита проверяет конкретные пары, сброс всегда отдаёт взятку", () => {
  const s = start();
  s.trump = "♣";
  const lead: Card[] = ["7♦", "К♦"];
  const hand: Card[] = ["8♦", "Т♦", "Т♣", "9♥"];
  s.hands = [[...lead, "8♣", "7♣"], hand];
  attack(s, lead);
  const allowed = (card: Card) =>
    canPlace(lead, {}, "К♦", card, hand, s.trump, opts);
  assert(!allowed("9♥") && !allowed("8♦") && !allowed("Т♣"));
  assert(allowed("Т♦"));
  assert(!canPlace(lead, { "7♦": "8♦" }, "7♦", "Т♦", hand, s.trump, opts));
  assert.deepEqual(orderReply(lead, ["Т♦", "8♦"], hand, s.trump, opts), [
    "8♦",
    "Т♦",
  ]);
  const copy = structuredClone(s);
  assert.throws(
    () =>
      apply(s, shaha, "1", {
        type: "cover",
        target: "К♦",
        card: "8♦",
      }),
    InvalidMove,
  );
  assert.throws(
    () => apply(s, shaha, "1", { type: "play", card: "8♦" }),
    InvalidMove,
  );
  assert.deepEqual(s, copy);
  const first = {
    type: "cover" as const,
    target: "К♦" as const,
    card: "Т♦" as const,
  };
  apply(s, shaha, "1", first);
  for (const id of ["0", "1"]) {
    const snapshot = view(JSON.parse(JSON.stringify(s)), shaha, id);
    assert.deepEqual(snapshot.defense, { "К♦": "Т♦" });
    assert.deepEqual(snapshot.counts, [2, 3]);
    assert.equal(snapshot.turn, 1);
    assert.equal(snapshot.step, 4);
    assert.equal(snapshot.last, null);
  }
  assert.throws(() => apply(s, shaha, "1", first), InvalidMove);
  assert.throws(
    () => apply(s, shaha, "0", { type: "undoDefense" }),
    InvalidMove,
  );
  assert.throws(
    () =>
      apply(s, shaha, "1", {
        type: "bundle",
        cards: ["8♦", "Т♦"],
        response: "discard",
      }),
    InvalidMove,
  );
  apply(s, shaha, "1", { type: "undoDefense" });
  assert.deepEqual(view(s, shaha, "0").defense, {});
  assert.deepEqual(view(s, shaha, "0").counts, [2, 4]);
  apply(s, shaha, "1", first);
  apply(s, shaha, "1", { type: "cover", target: "7♦", card: "8♦" });
  assert.deepEqual(view(s, shaha, "0").defense, {});
  assert.deepEqual(
    s.last!.plays.map((p) => p.card),
    [...lead, "8♦", "Т♦"],
  );
  assert.equal(s.last!.winner, 1);
  apply(copy, shaha, "1", {
    type: "bundle",
    response: "discard",
    cards: ["8♦", "Т♦"],
  });
  assert.equal(copy.last!.winner, 0);
  assert.equal(view(copy, shaha, "0").last!.plays[2].card, null);
});
test("Бот начинает с шахи только при включённом захвате всей взятки", () => {
  const s = start();
  s.trump = "♣";
  s.hands = [
    ["Т♦", "К♦", "Д♦", "7♣"],
    ["8♥", "6♠", "9♥", "Д♠"],
  ];
  attack(s, ["Т♦", "К♦", "Д♦"]);
  const normal = decide(
    view(s, shaha, "1"),
    shaha,
    s.sides,
    knownPlays(s, "1"),
  );
  assert.equal(normal.type, "bundle");
  const sweep = { ...shaha, shaha: { ...opts, sweep: true } };
  for (let i = 1; i <= 3; i++) {
    const action = decide(
      view(s, sweep, "1"),
      sweep,
      s.sides,
      knownPlays(s, "1"),
    );
    assert(action.type === "cover");
    if (i === 1) assert.equal(action.card, "6♠");
    apply(s, sweep, "1", action);
    const opponent = view(s, sweep, "0");
    assert.equal(opponent.step, i + 4);
    if (i < 3) {
      assert.equal(Object.keys(opponent.defense).length, i);
      assert.equal(opponent.counts[1], 4 - i);
      assert.equal(opponent.last, null);
    }
  }
  assert.equal(s.last!.winner, 1);
  assert.equal(s.last!.plays.length, 6);
  assert.equal(s.stock.length, 22);
});
test("Перехват до и после захода, возврат карт, запрет смешанных мастей", () => {
  const s = start();
  s.trump = "♥";
  s.hands = [
    ["Т♦", "К♦", "7♣", "8♣"],
    ["6♠", "В♥", "8♥", "9♥"],
  ];
  const intercept = { type: "intercept" as const };
  const cards = [...s.hands[1]];
  const copy = structuredClone(s);
  apply(copy, shaha, "1", intercept);
  apply(copy, shaha, "1", { type: "play", card: cards[0] });
  assert.throws(
    () => apply(copy, shaha, "1", { type: "finishLead" }),
    InvalidMove,
  );
  attack(s, ["Т♦", "К♦"]);
  assert.throws(() => apply(s, shaha, "1", intercept), InvalidMove);
  const r = { ...shaha, shaha: { ...opts, takeover: true } };
  apply(s, r, "1", intercept);
  assert.equal(s.hands[0].length, 4);
  for (const card of cards) apply(s, r, "1", { type: "play", card });
  apply(s, r, "1", { type: "finishLead" });
  assert.equal(s.trick.length, 4);
  assert.deepEqual(s.played, cards);
});
test("Штраф за ноль даже со взятками, пороги, 60:60 и конец на 12", () => {
  for (const [low, award] of [
    [0, 6],
    [1, 4],
    [30, 4],
    [31, 2],
    [59, 2],
    [60, 0],
  ]) {
    const s = start();
    s.points = [low, 120 - low];
    s.tricks = [2, 5];
    finish(s, shaha);
    assert.deepEqual(s.score, [award, 0]);
  }
  const s = start();
  s.score = [8, 0];
  s.points = [60, 60];
  finish(s, shaha);
  assert(s.double);
  s.points = [0, 120];
  finish(s, shaha);
  assert.deepEqual(s.score, [12, 0]);
  assert.equal(s.phase, "over");
  assert.deepEqual(s.winners, [1]);
});
test("Закрытый сброс скрыт от получателя и бота, очки возвращаются в конце кона", () => {
  for (const blindDiscard of [true, false, undefined]) {
    const r = rules.parse({ ...shaha, shaha: { ...opts, blindDiscard } });
    const s = start();
    s.stock = [];
    s.shown = "7♣";
    s.trump = "♣";
    s.hands = [
      ["6♠", "9♥", "8♣"],
      ["Т♦", "К♦", "Т♣"],
    ];
    attack(s, ["6♠", "9♥"], r);
    if (blindDiscard)
      apply(s, r, "1", {
        type: "bundle",
        cards: ["Т♦", "К♦"],
        response: "discard",
      });
    else {
      assert.throws(
        () =>
          apply(s, r, "1", {
            type: "bundle",
            cards: ["Т♦", "К♦"],
            response: "discard",
          }),
        InvalidMove,
      );
      apply(s, r, "1", { type: "discardOpen", card: "Т♦" });
      assert.deepEqual(view(s, r, "0").defense, { "6♠": "Т♦" });
      apply(s, r, "1", { type: "discardOpen", card: "К♦" });
    }
    const leader = view(s, r, "0");
    const reply = view(s, r, "1");
    const revealed = ["6♠", "9♥", "Т♦", "К♦"];
    assert.deepEqual(
      leader.last!.plays.map((p) => p.card),
      blindDiscard ? ["6♠", "9♥", null, null] : revealed,
    );
    assert.deepEqual(
      reply.last!.plays.map((p) => p.card),
      revealed,
    );
    assert.deepEqual(
      reply.last!.plays.map((p) => p.faceDown),
      [false, false, !!blindDiscard, !!blindDiscard],
    );
    assert.equal(leader.last!.points, blindDiscard ? null : 15);
    assert.deepEqual(leader.points, [blindDiscard ? null : 15, 0]);
    assert.deepEqual(
      knownPlays(s, "0"),
      blindDiscard ? revealed.slice(0, 2) : revealed,
    );
    assert.deepEqual(knownPlays(s, "1"), revealed);
    attack(s, ["8♣"], r);
    if (blindDiscard)
      assert.doesNotMatch(JSON.stringify(view(s, r, "0")), /Т♦|К♦/);
    apply(s, r, "1", { type: "cover", target: "8♣", card: "Т♣" });
    assert.deepEqual(view(s, r, "0").points, [15, 11]);
    assert.equal(view(s, r, "0").last!.plays[1].card, "Т♣");
    apply(s, r, "0", { type: "next" });
    assert.deepEqual(view(s, r, "0").points, [0, 0]);
    assert.deepEqual(s.hidden, [[], []]);
  }
});
test("Дуэли ботов со всеми сочетаниями правил, без потери карт", () => {
  for (let flags = 0; flags < 16; flags++) {
    const r = {
      ...shaha,
      shaha: {
        sweep: !!(flags & 1),
        fill: !!(flags & 2),
        takeover: !!(flags & 4),
        blindDiscard: !!(flags & 8),
      },
    };
    const s = start();
    while (s.phase !== "over") {
      assert(s.step < 3000);
      if (s.phase === "round") {
        assert.equal(s.points[0] + s.points[1], 120);
        apply(s, r, "0", { type: "next" });
        continue;
      }
      const actor = String(s.turn);
      const g = view(s, r, actor);
      apply(s, r, actor, decide(g, r, s.sides, knownPlays(s, actor)));
      const all = [...s.stock, ...s.played!, ...s.hands.flat()];
      assert.equal(all.length, 36);
      assert.equal(new Set(all).size, 36);
    }
    assert.equal(s.points[0] + s.points[1], 120);
  }
});

function teamStart(r = shaha) {
  const state = initial(
    [0, 1, 2, 3].map((seat) => ({
      seat,
      id: String(seat),
      team: 1 + (seat % 2),
      nickname: "Игрок " + seat,
    })),
    r,
  );
  state.turn = 0;
  return state;
}
test("2×2: четыре руки, три ответа, перебитая связка с козырем и закрытый сброс", () => {
  const s = teamStart();
  assert.deepEqual(
    s.hands.map((h) => h.length),
    [4, 4, 4, 4],
  );
  assert.equal(s.stock.length, 20);
  assert(s.stock.includes(s.shown!));
  s.trump = "♣";
  s.shown = "9♣";
  s.hands = [
    ["7♦", "К♦", "7♥", "8♥"],
    ["Т♠", "10♠", "9♥", "В♥"],
    ["10♦", "Т♣", "К♥", "Д♥"],
    ["8♦", "7♣", "7♠", "8♠"],
  ];
  s.stock = deck(36).filter((c) => !s.hands.flat().includes(c));
  const stock = [...s.stock];
  attack(s, ["7♦", "К♦"]);
  assert.equal(s.turn, 3);
  const cover = (id: string, target: Card, card: Card) =>
    apply(s, shaha, id, { type: "cover", target, card });
  cover("3", "7♦", "8♦");
  cover("3", "К♦", "7♣");
  assert.equal(s.turn, 2);
  assert.deepEqual(
    s.trick.map((p) => p.card),
    ["8♦", "7♣"],
  );
  assert.throws(() => cover("2", "К♦", "10♦"), InvalidMove);
  cover("2", "7♣", "Т♣");
  cover("2", "8♦", "10♦");
  assert.equal(s.turn, 1);
  assert.equal(s.stock.length, 20);
  assert(!s.last?.plays.length);
  apply(s, shaha, "1", {
    type: "bundle",
    cards: ["Т♠", "10♠"],
    response: "discard",
  });
  assert.equal(s.last?.winner, 2);
  assert.equal(s.turn, 2);
  assert.deepEqual(s.tricks, [1, 0]);
  assert.deepEqual(s.points, [46, 0]);
  assert.equal(s.stock.length, 12);
  for (const [index, seat] of [2, 1, 0, 3].entries()) {
    assert.deepEqual(s.hands[seat].slice(-2), [stock[index], stock[index + 4]]);
    const v = view(s, shaha, String(seat));
    assert.equal(v.last?.plays.length, 8);
    if (seat !== 1) {
      assert.equal(v.points[0], null);
      assert.deepEqual(
        v.last?.plays.slice(-2).map((p) => p.card),
        [null, null],
      );
      assert(!knownPlays(s, String(seat)).includes("Т♠"));
    }
  }
});
test("2×2: сброс не меняет цель, шаха удерживает взятку до четвёртого игрока", () => {
  const s = teamStart();
  s.hands = [["6♠"], ["Т♦"], ["Т♥"], ["Т♣"]];
  s.stock = [];
  attack(s, ["6♠"]);
  for (const seat of [3, 2, 1]) {
    const v = view(s, shaha, String(seat));
    assert.equal(v.previous.length, 3 - seat);
    assert(v.previous.every((p) => p.card === null));
    assert.equal(v.trick[0].card, "6♠");
    apply(s, shaha, String(seat), {
      type: "bundle",
      cards: [...s.hands[seat]],
      response: "discard",
    });
  }
  assert.equal(s.phase, "round");
  assert.deepEqual(s.points, [33, 0]);
  assert.equal(s.last?.winner, 0);
});
test("2×2: полные партии ботов со всеми настройками шахи", () => {
  for (let flags = 0; flags < 16; flags++) {
    const r = {
      ...shaha,
      shaha: {
        sweep: !!(flags & 1),
        fill: !!(flags & 2),
        takeover: !!(flags & 4),
        blindDiscard: !!(flags & 8),
      },
    };
    const s = teamStart(r);
    while (s.phase !== "over") {
      assert(s.step < 4000);
      if (s.phase === "round") {
        assert.equal(s.points[0] + s.points[1], 120);
        apply(s, r, "0", { type: "next" });
        continue;
      }
      const id = String(s.turn);
      const v = view(s, r, id);
      apply(s, r, id, decide(v, r, s.sides, knownPlays(s, id)));
      const all = [...s.stock, ...s.played!, ...s.hands.flat()];
      assert.equal(all.length, 36);
      assert.equal(new Set(all).size, 36);
    }
    assert.equal(s.points[0] + s.points[1], 120);
    assert.equal(s.winners.length, 1);
    assert(Math.max(...s.score) >= 12);
  }
});

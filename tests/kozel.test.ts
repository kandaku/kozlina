import { test } from "node:test";
import assert from "node:assert/strict";
import {
  apply,
  initial,
  InvalidMove,
  legal,
  view,
} from "../src/game/kozel/engine";
import { rules, presets, suits, Rules } from "../src/game/kozel/rules";
import { formats, GameMode, modes, team } from "../src/game/modes";
import { decide } from "../src/game/kozel/bot";
const players = (mode: GameMode) =>
  Array.from({ length: modes[mode].playerCount }, (_, seat) => ({
    id: String(seat),
    nickname: "Игрок " + seat,
    team: team(mode, seat),
    seat,
  }));
test("Бот берёт ценную взятку и отдаёт очки союзнику", () => {
  const r = presets[0];
  const state = initial(players("TEAM_2V2"), r);
  state.turn = 0;
  state.trick = [
    { seat: 3, card: "Т♥" },
    { seat: 2, card: "7♥" },
    { seat: 1, card: "10♥" },
  ];
  state.hands[0] = ["Т♦", "7♣"];
  const choose = () =>
    decide(
      view(state, r, "0"),
      r,
      state.sides,
      state.trick.map((p) => p.card),
    );
  assert.deepEqual(choose(), { type: "play", card: "7♣" });
  state.trick[1].card = "Д♣";
  assert.deepEqual(choose(), { type: "play", card: "Т♦" });
});
test("Боты доигрывают все форматы с заказом и добором", () => {
  for (const mode of formats) {
    const r: Rules = {
      ...presets[3],
      trump: "order",
      force: true,
      beat: true,
      protectPartner: true,
    };
    const s = initial(players(mode), r);
    while (s.phase === "play" || s.phase === "choose") {
      const actor = s.ids[s.turn];
      apply(s, r, actor, decide(view(s, r, actor), r, s.sides, s.played ?? []));
    }
    assert.equal(
      s.points.reduce((a, b) => a + b),
      120,
    );
  }
});
for (const mode of formats)
  test(mode + " · полноценные партии по четырём вариантам", () => {
    for (const r of presets) {
      const s = initial(players(mode), rules.parse(r));
      const n = s.ids.length;
      for (let i = 0; s.phase !== "over"; i++) {
        assert(i < 5000);
        if (s.phase === "round") {
          const h = s.history.at(-1)!;
          assert.equal(
            h.points.reduce((x, y) => x + y),
            120,
          );
          assert.equal(
            h.tricks.reduce((x, y) => x + y),
            Math.floor(r.size / n),
          );
          apply(s, r, "0", { type: "next" });
          continue;
        }
        if (s.phase === "choose") {
          apply(s, r, String(s.turn), { type: "choose", trump: suits[i % 4] });
          continue;
        }
        const current = view(s, r, String(s.turn));
        assert(current.allowed.length > 0);
        assert(!("hands" in current));
        assert.equal(typeof current.stock, "number");
        const card = current.allowed[i % current.allowed.length];
        assert.throws(
          () => apply(s, r, String((s.turn + 1) % n), { type: "play", card }),
          InvalidMove,
        );
        apply(s, r, String(s.turn), { type: "play", card });
      }
      assert(s.winners.length > 0);
      assert.equal(
        s.points.reduce((x, y) => x + y),
        120,
      );
      assert(s.hands.every((h) => !h.length));
    }
  });
test("Своя масть, обязательный козырь, перебивание и защита союзника", () => {
  const r = { ...presets[0], force: true, beat: true };
  const s = initial(players("TEAM_2V2"), r);
  s.turn = 2;
  s.trick = [
    { seat: 0, card: "К♦" },
    { seat: 1, card: "9♦" },
  ];
  s.hands[2] = ["Д♦", "Т♦", "7♦", "8♣", "Т♠"];
  assert.deepEqual(legal(s, r, 2), ["Т♦"]);
  assert.throws(
    () => apply(s, r, "2", { type: "play", card: "7♦" }),
    InvalidMove,
  );
  s.hands[2] = ["Д♦", "8♣", "Т♠"];
  assert.deepEqual(legal(s, r, 2), ["Д♦", "8♣"]);
  assert.deepEqual(legal(s, { ...r, protectPartner: true }, 2), s.hands[2]);
  s.trick[1].card = "Т♣";
  assert.deepEqual(legal(s, r, 2), ["Д♦"]);
});
test("Семёрка берёт даму, добор начинает победитель", () => {
  const r = presets[3];
  const s = initial(players("DUEL"), r);
  s.turn = 0;
  s.hands = [["Д♣"], ["7♣"]];
  s.stock = ["Т♥", "9♠"];
  apply(s, r, "0", { type: "play", card: "Д♣" });
  apply(s, r, "1", { type: "play", card: "7♣" });
  assert.equal(s.turn, 1);
  assert.deepEqual(s.hands, [["9♠"], ["Т♥"]]);
  assert.equal(s.points[1], 3);
});
test("Ничья, двойная запись, дополнительные очки, победа и ограничения", () => {
  const r: Rules = { ...presets[0], last: 5, target: 12 };
  const s = initial(players("DUEL"), r);
  s.turn = 0;
  s.points = [0, 5];
  s.hands = [["9♦"], ["8♦"]];
  apply(s, r, "0", { type: "play", card: "9♦" });
  apply(s, r, "1", { type: "play", card: "8♦" });
  assert(s.double);
  assert.deepEqual(s.score, [0, 0]);
  apply(s, r, "1", { type: "next" });
  s.turn = 0;
  s.hands = [["Т♦"], ["8♦"]];
  apply(s, r, "0", { type: "play", card: "Т♦" });
  apply(s, r, "1", { type: "play", card: "8♦" });
  assert.deepEqual(s.points, [16, 0]);
  assert.deepEqual(s.score, [12, 0]);
  assert.equal(s.phase, "over");
  assert.throws(() => apply(s, r, "1", { type: "next" }), InvalidMove);
  assert(!rules.safeParse({ ...r, permanent: ["7♣", "7♣"] }).success);
  assert(!rules.safeParse({ ...r, size: 24, permanent: ["7♣"] }).success);
});

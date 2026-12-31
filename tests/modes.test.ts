import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { preProcessFile } from "typescript";
import { z } from "zod";
import { defineEngine, GameConflict, type Context } from "../src/game/engine";
import { config, rulesets } from "../src/game/core";
import { engineFor } from "../src/game/server";
import { gameUI } from "../src/game/client";

test("каждый режим имеет экран, рабочие настройки и движок для своих форматов", () => {
  assert.equal(new Set(rulesets.map((r) => r.id)).size, rulesets.length);
  for (const mode of rulesets)
    for (const format of mode.formats) {
      const ui = gameUI[mode.id];
      assert.ok(ui.Match);
      const options = config.parse({
        gameMode: format,
        rulesetId: mode.id,
        rulesetVersion: mode.version,
        settings: { rules: ui.defaults(format) },
      });
      assert.ok(engineFor(options));
      assert.throws(() => engineFor({ ...options, rulesetVersion: 9999 }));
    }
});

test("только реестры могут импортировать чужой игровой модуль", () => {
  const root = resolve("src/game");
  const registries = new Set(
    ["core.ts", "server.ts", "client.ts"].map((f) => join(root, f)),
  );
  function owner(file: string) {
    const [folder] = relative(root, file).split(sep);
    return rulesets.find((rule) => rule.id === folder)?.id;
  }
  for (const name of readdirSync("src", {
    recursive: true,
    encoding: "utf8",
  })) {
    const file = resolve("src", name);
    if (!/\.tsx?$/.test(file) || registries.has(file)) continue;
    const { importedFiles } = preProcessFile(readFileSync(file, "utf8"));
    for (const { fileName } of importedFiles) {
      if (!fileName.startsWith(".")) continue;
      const target = owner(resolve(dirname(file), fileName));
      if (target)
        assert.equal(owner(file), target, name + " импортирует " + fileName);
    }
  }
});

// Test-only game. Each card is an instance with an ability, no suits or tricks.
type Rune = { id: number; ability: "freeze" | "fire"; power: number };
type Board = {
  pool: Rune[];
  privateCards: Record<string, Rune>;
  frozen: string | null;
  index: number;
};
const settings = z.strictObject({ size: z.number().int().min(3) });
const action = z.strictObject({ cast: z.number().int(), target: z.string() });
const runes = defineEngine<
  Board,
  z.infer<typeof settings>,
  z.infer<typeof action>,
  { mine: Rune; frozen: string | null }
>({
  rules: settings,
  action,
  start(ctx, rules) {
    const pool = Array.from({ length: rules.size }, (_, id): Rune => ({
      id,
      ability: id === 0 ? "freeze" : "fire",
      power: id + 1,
    }));
    const privateCards = Object.fromEntries(
      ctx.players.map((p) => [p.id, pool.shift()!]),
    );
    return {
      state: { pool, privateCards, index: 0, frozen: null },
      deadline: 100,
    };
  },
  project: (s, _, id) => ({ mine: s.privateCards[id], frozen: s.frozen }),
  step: (s) => s.index,
  result: (s) =>
    s.index < 2
      ? null
      : Object.keys(s.privateCards).filter((id) => id !== s.frozen),
  advance(_, s, _rules, cmd) {
    if (cmd) {
      const rune = s.privateCards[cmd.actor];
      if (
        rune.id !== cmd.action.cast ||
        rune.ability !== "freeze" ||
        !Object.hasOwn(s.privateCards, cmd.action.target)
      )
        throw new GameConflict("Недоступная руна");
      s.frozen = cmd.action.target;
    }
    s.index++;
    return { state: s, deadline: 200 };
  },
});

test("другая колода, способность карты, личные данные, таймер и завершение", () => {
  const ctx: Context = {
    gameMode: "DUEL",
    deadline: null,
    settings: {
      rules: { size: 7 },
      turnTimeLimit: null,
      reconnectTimeout: 120,
    },
    players: ["one", "two"].map((id, seat) => ({
      id,
      nickname: id,
      isBot: false,
      seat,
      team: null,
    })),
  };
  const { state } = runes.start(ctx);
  assert.equal((state.pool as Rune[]).length, 5);
  const own = runes.project(ctx, state, "one");
  assert.deepEqual(own, {
    mine: { id: 0, ability: "freeze", power: 1 },
    frozen: null,
  });
  const cmd = { actor: "one", action: { cast: 0, target: "two" }, step: 0 };
  assert.throws(
    () =>
      runes.advance(ctx, state, {
        ...cmd,
        action: { type: "play", card: "6♠" },
      }),
    z.ZodError,
  );
  assert.throws(
    () => runes.advance(ctx, state, { ...cmd, actor: "two" }),
    GameConflict,
  );
  const update = runes.advance(ctx, JSON.parse(JSON.stringify(state)), cmd);
  assert.equal(update.deadline, 200);
  assert.deepEqual(update.winnerIds, []);
  assert.deepEqual(update.views.get("two"), {
    mine: { id: 1, ability: "fire", power: 2 },
    frozen: "two",
  });
  assert.deepEqual(
    update.views.get("one"),
    runes.project(ctx, update.state, "one"),
  );
  assert.throws(() => runes.advance(ctx, update.state, cmd), GameConflict);
  const final = runes.advance(ctx, update.state);
  assert.deepEqual(final.winnerIds, ["one"]);
  assert.equal(final.deadline, null);
  assert.throws(() => runes.advance(ctx, final.state), GameConflict);
});

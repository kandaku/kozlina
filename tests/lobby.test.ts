import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { io } from "socket.io-client";
import { database } from "./database";
import { formats, modes, GameMode } from "../src/game/modes";
import type { Room, User, Listing } from "../src/shared";
import { presets, shaha } from "../src/game/kozel/rules";
import type { View, GameState } from "../src/game/kozel/engine";

const options = (gameMode: GameMode = "DUEL") => ({
  gameMode,
  name: "Комната",
  visibility: "PUBLIC",
  rulesetId: "preview",
  rulesetVersion: 1,
  settings: {},
});
async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 80; i++) {
    if (await check()) return;
    await delay(50);
  }
  assert.fail("Изменение не получено");
}
const timeout = Number(process.env.LOBBY_TEST_TIMEOUT_MS) || 90000;
test("PostgreSQL, API и Socket.IO", { timeout }, async (t) => {
  const pg = await database();
  const { db } = await import("../src/server/db");
  const { api } = await import("../src/server/api");
  const { realtime } = await import("../src/server/realtime");
  const origin = "http://localhost:3000";
  const http = createServer();
  const hub = realtime(http, origin);
  const handle = api(hub, origin);
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  assert(address && typeof address !== "string");
  const url = "http://127.0.0.1:" + address.port;
  t.after(async () => {
    await hub.close();
    await db.$disconnect();
    await pg.stop();
  });
  function call(
    cookie: string,
    path: string,
    method = "GET",
    data?: unknown,
    source = origin,
    clientIp = "127.0.0.1",
  ) {
    return handle(
      new Request(origin + "/api/" + path, {
        method,
        headers: {
          cookie,
          origin: source,
          "x-kozel": "1",
          "x-forwarded-for": clientIp,
        },
        body: JSON.stringify(data),
      }),
    );
  }
  async function expect<T = Room>(
    res: Promise<Response>,
    status = 200,
  ): Promise<T> {
    const response = await res;
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  }
  async function registerPlayer(nickname: string, clientIp?: string) {
    const response = await call(
      "",
      "auth/register",
      "POST",
      { nickname, password: "п а!5" },
      origin,
      clientIp,
    );
    assert.equal(response.status, 201);
    const header = response.headers.get("set-cookie")!;
    assert.match(header, /HttpOnly/);
    const cookie = header.split(";")[0];
    const { id } = (await response.json()) as User;
    const connect = async () => {
      const socket = io(url, {
        extraHeaders: { Cookie: cookie, Origin: origin },
        transports: ["websocket"],
        forceNew: true,
        reconnection: false,
      });
      await new Promise<void>((ok, fail) =>
        socket.once("connect", ok).once("connect_error", fail),
      );
      return socket;
    };
    const socket = await connect();
    const request = (path: string, method?: string, input?: unknown) =>
      call(cookie, path, method, input, origin, clientIp);
    const cmd = (code: string, action: string, input?: unknown) =>
      request(
        (action === "finish-preview" ? "games/" : "lobbies/") +
          code +
          (action === "close" ? "" : "/" + action),
        action === "close"
          ? "DELETE"
          : action === "settings"
            ? "PATCH"
            : "POST",
        input,
      );
    const create = (input = options()) =>
      expect(request("lobbies", "POST", input), 201);
    return { request, cmd, create, socket, connect, id, cookie };
  }
  await t.test("Авторизация, валидация, CSRF, истечение сессии", async () => {
    await expect(call("", "lobbies"), 401);
    await expect(
      call(
        "",
        "auth/register",
        "POST",
        { nickname: "aa" },
        "https://example.org",
      ),
      403,
    );
    await expect(call("", "auth/register", "POST", { nickname: "a\nb" }), 400);
    await expect(call("", "auth/guest", "POST", { nickname: "Игрок" }), 401);
    const credentials = { nickname: "иван иванов", password: "п а!5" };
    await expect(
      call("", "auth/register", "POST", {
        ...credentials,
        password: "😀😀😀😀",
      }),
      400,
    );
    const g = await registerPlayer("  Иван   Иванов ", "192.0.2.56");
    const jwt = g.cookie.split("=")[1];
    const claims = JSON.parse(
      Buffer.from(jwt.split(".")[1], "base64url").toString(),
    );
    assert.equal(claims.sub, g.id);
    assert.equal(claims.exp - claims.iat, 30 * 86400);
    assert.equal(jwt.split(".").length, 3);
    await expect(call(g.cookie + "x", "auth/me"), 401);
    await expect(call("", "auth/register", "POST", credentials), 409);
    await expect(
      call("", "auth/login", "POST", { ...credentials, password: "wrong" }),
      401,
    );
    const login = await call("", "auth/login", "POST", credentials);
    assert.equal(login.status, 200);
    assert.deepEqual(await login.json(), {
      id: g.id,
      nickname: "Иван Иванов",
      avatarId: null,
      diamonds: 0,
      cardSkin: "classic",
      ownedSkins: ["classic"],
    });
    const png =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    await expect(call("", "auth/avatar", "POST", png), 401);
    for (const value of [
      "https://127.0.0.1/test.jpg",
      "http://example.org/a.jpg",
      "data:image/png;base64,ZmFrZQ==",
    ])
      await expect(g.request("auth/avatar", "POST", value), 400);
    const avatar = await expect<string>(g.request("auth/avatar", "POST", png));
    assert.match(avatar, /^data:image\/webp;base64,/);
    const nickname = "Иван Иванов";
    const saved = await expect<User>(
      g.request("auth/me", "PATCH", { nickname, avatar }),
    );
    assert(saved.avatarId);
    const path = "avatars/" + saved.avatarId;
    const photo = await g.request(path);
    assert.equal(photo.headers.get("content-type"), "image/webp");
    const bytes = Buffer.from(await photo.arrayBuffer());
    assert(bytes.length <= 24000);
    assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
    assert.equal(
      (await expect<User>(g.request("auth/me", "PATCH", { nickname })))
        .avatarId,
      saved.avatarId,
    );
    await expect(g.request("auth/me", "PATCH", { nickname, avatar: null }));
    await expect(g.request(path), 404);
    const second = login.headers.get("set-cookie")!.split(";")[0];
    assert.notEqual(g.cookie, second);
    await expect(call(second, "auth/logout", "POST"));
    await expect(call(second, "auth/me"), 401);
    const blank = { nickname: "Пробелы", password: "     " };
    await expect(call("", "auth/register", "POST", blank), 201);
    await expect(call("", "auth/login", "POST", blank));
    await expect(g.request("auth/me", "PATCH", { nickname: "пробелы" }), 409);
    assert.equal(
      (await expect<User>(g.request("auth/me"))).nickname,
      "Иван Иванов",
    );
    assert.equal(
      (await expect<User>(g.request("auth/me", "PATCH", { nickname: "Антон" })))
        .nickname,
      "Антон",
    );
    await db.session.updateMany({
      where: { userId: g.id },
      data: { expiresAt: new Date(0) },
    });
    await expect(g.request("auth/me"), 401);
    g.socket.disconnect();
  });
  const a = await registerPlayer("Анна", "192.0.2.11"),
    b = await registerPlayer("Борис", "192.0.2.12"),
    c = await registerPlayer("Вера", "192.0.2.13"),
    d = await registerPlayer("Глеб", "192.0.2.14"),
    other = await registerPlayer("Даша", "192.0.2.15");
  const all = [a, b, c, d];
  await t.test(
    "После перезапуска закрывается комната с истекающим сроком простоя",
    async () => {
      const host = await registerPlayer("Таймер", "192.0.2.78");
      try {
        const { code } = await host.create();
        await db.lobby.update({
          where: { code },
          data: { lastActivityAt: new Date(Date.now() - 3600000 + 1000) },
        });
        await hub.recover();
        assert.equal(
          (await expect(host.request("lobbies/" + code))).status,
          "WAITING",
        );
        await until(
          async () =>
            !(await db.lobbyPlayer.findUnique({ where: { userId: host.id } })),
        );
        assert.equal(
          (await db.lobby.findUniqueOrThrow({ where: { code } })).status,
          "CLOSED",
        );
      } finally {
        host.socket.disconnect();
      }
    },
  );
  await t.test(
    "Оформление покупается один раз и меняется только при старте партии",
    async () => {
      const host = await registerPlayer("Коллекционер", "192.0.2.72");
      try {
        const choose = (skin: string, buy = false) =>
          host.request("auth/card", "POST", { skin, buy });
        await expect(choose("lights"), 409);
        await expect(choose("lights", true), 409);
        await expect(choose("unknown", true), 400);
        await expect(
          host.request("auth/card", "POST", {
            skin: "lights",
            buy: true,
            price: 0,
          }),
          400,
        );
        await db.user.update({
          where: { id: host.id },
          data: { diamonds: 30 },
        });
        const { code } = await host.create({
          ...options(),
          rulesetId: "kozel",
          settings: { rules: shaha },
        });
        await expect(host.cmd(code, "bot", { seat: 1 }));
        const start = async () => {
          await expect(host.cmd(code, "ready", { isReady: true }));
          return expect(host.cmd(code, "start"));
        };
        const first = await start();
        const results = await Promise.all([
          choose("lights", true),
          choose("lights", true),
        ]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
        const account = await expect<import("../src/shared").Account>(
          host.request("auth/me"),
        );
        assert.equal(account.diamonds, 15);
        assert.deepEqual(account.ownedSkins, ["classic", "lights"]);
        assert.equal(account.cardSkin, "lights");
        const check = async (skin: string) => {
          const room = await expect(host.request("games/" + code));
          assert.equal(
            room.players.find((p) => p.id === host.id)?.cardSkin,
            skin,
          );
          assert(!("ownedSkins" in room.players[0]));
        };
        await check("classic");
        await expect(
          host.request("games/" + code + "/return", "POST", {
            gameId: first.gameId,
          }),
        );
        const second = await start();
        await check("lights");
        await expect(choose("classic"));
        await check("lights");
        assert.equal(
          (await expect<{ diamonds: number }>(choose("lights"))).diamonds,
          15,
        );
        await expect(
          host.request("games/" + code + "/return", "POST", {
            gameId: second.gameId,
          }),
        );
        await expect(host.cmd(code, "close"));
      } finally {
        host.socket.disconnect();
      }
    },
  );
  await t.test(
    "Закрытие пустующего лобби и партии с ботом через час",
    async () => {
      const host = await registerPlayer("Стол", "192.0.2.55");
      try {
        const stale = new Date(Date.now() - 3601000);
        for (const playing of [false, true]) {
          const { code } = await host.create({
            ...options(),
            rulesetId: "kozel",
            settings: { rules: shaha, turnTimeLimit: 60 },
          });
          const room = await expect(host.cmd(code, "bot", { seat: 1 }));
          const bot = room.players.find((p) => p.isBot)!;
          await db.lobby.update({
            where: { code },
            data: { lastActivityAt: stale },
          });
          await expect(host.cmd(code, "ready", { isReady: true }));
          await hub.expireIdle();
          await expect(host.request("lobbies/" + code));
          const gameId = playing
            ? (await expect(host.cmd(code, "start"))).gameId
            : null;
          await db.lobby.update({
            where: { code },
            data: { lastActivityAt: stale },
          });
          let removed = "";
          host.socket.once("lobby:removed", (closed: string) => {
            removed = closed;
          });
          await hub.expireIdle();
          await until(async () => removed === code);
          assert.equal(await expect(host.request("lobbies/current")), null);
          assert.equal(
            await db.user.findUnique({ where: { id: bot.id } }),
            null,
          );
          assert.equal(
            (await db.lobby.findUniqueOrThrow({ where: { code } })).status,
            "CLOSED",
          );
          if (gameId) {
            const game = await db.game.findUniqueOrThrow({
              where: { id: gameId },
            });
            assert.equal(game.status, "FINISHED");
            assert.equal(game.deadline, null);
          }
        }
      } finally {
        host.socket.disconnect();
      }
    },
  );
  for (const mode of formats)
    await t.test(
      mode + " · вместимость, запуск, история и реванш",
      async () => {
        const r = await a.create(options(mode));
        const code = r.code;
        const group = all.slice(0, modes[mode].playerCount);
        await expect(a.cmd(code, "start"), 409);
        const listings = await expect<Listing[]>(b.request("lobbies"));
        assert.equal(listings[0].code, code);
        for (const p of group.slice(1)) await expect(p.cmd(code, "join"));
        const full = await expect(a.request("lobbies/" + code));
        assert.deepEqual(
          full.players.map((p) => p.team),
          mode === "TEAM_2V2" ? [1, 2, 1, 2] : group.map(() => null),
        );
        await expect(other.cmd(code, "join"), 409);
        await expect(b.cmd(code, "start"), 403);
        await expect(a.cmd(code, "start"), 409);
        for (const p of group)
          await expect(p.cmd(code, "ready", { isReady: true }));
        const starts = await Promise.all([
          a.cmd(code, "start"),
          a.cmd(code, "start"),
        ]);
        assert.deepEqual(starts.map((s) => s.status).sort(), [200, 409]);
        const game = await expect(b.request("games/" + code));
        await expect(other.request("games/" + code), 403);
        await expect(other.cmd(code, "join"), 409);
        await expect(a.cmd(code, "settings", options()), 409);
        await expect(b.cmd(code, "leave"), 409);
        const chat = "chat/" + game.gameId;
        await expect(other.request(chat), 403);
        await expect(other.request(chat, "POST", "текст"), 403);
        await expect(a.request(chat, "POST", "   "), 400);
        await expect(a.request(chat, "POST", "я".repeat(501)), 400);
        const sent = await expect<{ userId: string; text: string }>(
          a.request(chat, "POST", "  Привет! "),
          201,
        );
        assert.equal(sent.userId, a.id);
        assert.equal(sent.text, "Привет!");
        assert.deepEqual(await expect(b.request(chat)), [sent]);
        const finish = await expect(
          a.cmd(code, "finish-preview", { gameId: game.gameId }),
        );
        assert(finish.players.every((p) => !p.isReady));
        const record = await db.game.findUniqueOrThrow({
          where: { id: game.gameId! },
        });
        assert.equal(record.status, "FINISHED");
        await expect(a.request(chat), 403);
        assert.equal(
          await db.chatMessage.count({ where: { gameId: record.id } }),
          0,
        );
        await assert.rejects(
          db.game.update({ where: { id: record.id }, data: { config: {} } }),
          /Immutable game configuration/,
        );
        for (const p of group)
          await expect(p.cmd(code, "ready", { isReady: true }));
        const again = await expect(a.cmd(code, "start"));
        assert.notEqual(again.gameId, game.gameId);
        await expect(
          a.cmd(code, "finish-preview", { gameId: game.gameId }),
          409,
        );
        await expect(a.cmd(code, "finish-preview", { gameId: again.gameId }));
        await expect(
          a.cmd(code, "settings", {
            ...options(),
            gameMode: mode,
            name: "Новое имя",
          }),
        );
        assert.deepEqual(
          (await db.game.findUniqueOrThrow({ where: { id: record.id } }))
            .config,
          record.config,
        );
        await expect(a.cmd(code, "close"));
      },
    );
  await t.test("Пароль, смена мест, настроек и владельца", async () => {
    const input = {
      ...options("TEAM_2V2"),
      visibility: "PRIVATE",
      password: "секрет",
    };
    const r = await b.create(input);
    assert(!JSON.stringify(r).includes("password"));
    const code = r.code;
    await expect(c.cmd("ABCDEF", "join"), 404);
    assert.deepEqual(await expect(c.request("lobbies")), []);
    await expect(c.cmd(code, "join", { password: "нет" }), 403);
    await expect(c.cmd(code, "join", { password: input.password }));
    await expect(c.cmd(code, "join"));
    await expect(c.cmd(code, "seat", { seat: 0 }), 409);
    await expect(c.cmd(code, "ready", { isReady: true }));
    const renamed = await expect(
      b.cmd(code, "settings", { ...input, name: "Клуб" }),
    );
    assert(renamed.players[1].isReady);
    const moved = await expect(c.cmd(code, "seat", { seat: 3 }));
    assert(!moved.players[1].isReady);
    const compact = await expect(
      b.cmd(code, "settings", options("FREE_FOR_ALL_3")),
    );
    assert.equal(compact.players[1].seat, 1);
    await expect(d.cmd(code, "join"));
    await expect(b.cmd(code, "settings", options()), 409);
    await expect(c.cmd(code, "close"), 403);
    await expect(b.cmd(code, "transfer-host", { userId: c.id }));
    await expect(c.cmd(code, "kick", { userId: d.id }));
    await expect(d.request("lobbies/" + code), 403);
    await expect(c.cmd(code, "leave"));
    assert.equal((await expect(b.request("lobbies/" + code))).hostId, b.id);
    await expect(b.cmd(code, "leave"));
  });
  await t.test(
    "Личные варианты, закрытая рука, проверка и конкуренция ходов",
    async () => {
      const variant = { ...presets[3], name: "Домашний" };
      const { code } = await d.create({
        ...options(),
        rulesetId: "kozel",
        settings: { rules: variant },
      });
      await expect(a.cmd(code, "join"));
      await expect(a.request("presets", "POST", variant), 403);
      await expect(d.request("presets", "POST", variant));
      assert.deepEqual(await expect(a.request("presets")), []);
      await expect(
        a.cmd(code, "settings", {
          ...options(),
          rulesetId: "kozel",
          settings: { rules: variant },
        }),
        403,
      );
      await expect(a.cmd(code, "ready", { isReady: true }));
      await expect(d.cmd(code, "ready", { isReady: true }));
      const started = await expect(d.cmd(code, "start"));
      assert(!("play" in started));
      const url = "games/" + code;
      const read = async (p: typeof a) =>
        (await expect<Room & { play: View }>(p.request(url))).play;
      const hand = await read(d),
        second = await read(a);
      assert.equal(started.settings.turnTimeLimit, 60);
      assert.equal(started.deadline, hand.motion!.until + 60000);
      assert.equal(hand.hand.length, 4);
      assert(!("hands" in second));
      assert.equal(hand.stock, 24);
      assert(!hand.hand.some((c) => second.hand.includes(c)));
      const players = [d, a];
      const actor = players[hand.turn],
        opponent = players[1 - hand.turn];
      const state = await read(actor);
      const wrong = (await read(opponent)).hand[0];
      const play = (p: typeof a, c: string) =>
        p.request(url + "/move", "POST", {
          gameId: started.gameId,
          step: 0,
          action: { type: "play", card: c },
        });
      assert.equal(hand.motion?.kind, "deal");
      await expect(play(actor, state.allowed[0]), 409);
      await delay(Math.max(0, hand.motion!.until - Date.now() + 10));
      await expect(play(opponent, wrong), 409);
      await expect(play(actor, wrong), 409);
      await expect(play(other, state.allowed[0]), 403);
      await expect(
        d.cmd(code, "finish-preview", { gameId: started.gameId }),
        409,
      );
      const frames = new Map<string, View>();
      for (const player of [actor, opponent, other]) {
        player.socket.once(
          "lobby:updated",
          (_room: Room, frame?: { play: View }) => {
            if (frame) frames.set(player.id, frame.play);
          },
        );
      }
      const moves = await Promise.all([
        play(actor, state.allowed[0]),
        play(actor, state.allowed[0]),
      ]);
      assert.deepEqual(moves.map((v) => v.status).sort(), [200, 409]);
      const reply = await read(opponent);
      assert.equal(reply.step, 1);
      await until(async () => frames.size >= 2);
      assert.deepEqual(frames.get(opponent.id), reply);
      assert.deepEqual(frames.get(actor.id), await read(actor));
      assert(!frames.has(other.id));
      await expect(
        opponent.request(url + "/move", "POST", {
          gameId: started.gameId,
          step: 1,
          action: { type: "play", card: reply.allowed[0] },
        }),
      );
      const pause = await read(actor);
      assert.equal(pause.motion?.kind, "collect");
      assert(pause.motion?.draw);
      assert(pause.motion.until > Date.now() + 2000);
      const winner = pause.turn === hand.seat ? d : a;
      await expect(
        winner.request(url + "/move", "POST", {
          gameId: started.gameId,
          step: 2,
          action: { type: "play", card: (await read(winner)).allowed[0] },
        }),
        409,
      );
      await expect(
        a.request(url + "/return", "POST", { gameId: started.gameId }),
        403,
      );
      await expect(
        d.request(url + "/return", "POST", { gameId: started.gameId }),
      );
      await expect(d.cmd(code, "close"));
    },
  );
  for (const bot of [false, true])
    await t.test(
      "Поэтапная защита через API · " + (bot ? "бот" : "игрок"),
      async (scenario) => {
        const d = await registerPlayer(
          bot ? "Ходящий бот" : "Ходящий",
          "192.0.2.1",
        );
        const b = await registerPlayer(
          bot ? "Защитник бот" : "Защитник",
          "192.0.2.2",
        );
        scenario.after(() => {
          d.socket.disconnect();
          b.socket.disconnect();
        });
        const { code } = await d.create({
          ...options(),
          rulesetId: "kozel",
          settings: { turnTimeLimit: 60, rules: shaha },
        });
        if (bot) await expect(d.cmd(code, "bot", { seat: 1 }));
        else {
          await expect(b.cmd(code, "join"));
          await expect(b.cmd(code, "ready", { isReady: true }));
        }
        await expect(d.cmd(code, "ready", { isReady: true }));
        const started = await expect(d.cmd(code, "start"));
        const gameId = started.gameId!;
        const record = await db.game.findUniqueOrThrow({
          where: { id: gameId },
        });
        const state = record.state as unknown as GameState;
        state.turn = 0;
        state.motion = null;
        state.trump = "♣";
        state.shown = "7♣";
        state.hands = [
          ["7♦", "К♦"],
          ["8♦", "Т♦"],
        ];
        state.stock = [];
        state.score = [10, 0];
        state.points = [40, 65];
        await db.game.update({
          where: { id: gameId },
          data: { state, deadline: new Date(Date.now() + 60000) },
        });
        const path = "games/" + code;
        const read = () => expect<Room & { play: View }>(d.request(path));
        const play = (player: typeof d, step: number, action: unknown) =>
          expect(
            player.request(path + "/move", "POST", { gameId, step, action }),
          );
        const opening = await play(d, 0, { type: "play", card: "7♦" });
        const pending = await expect<Room & { play: View }>(
          (bot ? d : b).request(path),
        );
        assert(pending.play.building);
        assert.equal(pending.play.trick[0].card, "7♦");
        const second = await play(d, 1, { type: "play", card: "К♦" });
        assert.equal(second.deadline, opening.deadline);
        const lead = await play(d, 2, { type: "finishLead" });
        const first = { type: "cover", target: "7♦", card: "8♦" };
        if (bot) await until(async () => (await read()).play.step >= 4);
        else await play(b, 3, first);
        const partial = await read();
        assert.deepEqual(partial.play.defense, { "7♦": "8♦" });
        assert.equal(partial.play.motion, null);
        assert.equal(partial.play.counts[1], 1);
        if (bot) {
          assert(partial.deadline! >= lead.deadline! + 800);
          await until(async () => (await read()).play.step >= 5);
        } else {
          assert.equal(partial.deadline, lead.deadline);
          await play(b, 4, { type: "undoDefense" });
          const undo = await read();
          assert.equal(undo.deadline, lead.deadline);
          assert.deepEqual(undo.play.defense, {});
          await play(b, 5, first);
          const finalMove = () =>
            b.request(path + "/move", "POST", {
              gameId,
              step: 6,
              action: { type: "cover", target: "К♦", card: "Т♦" },
            });
          const attempts = await Promise.all([finalMove(), finalMove()]);
          assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
        }
        const result = await read();
        assert.equal(result.play.last?.winner, 1);
        assert.equal(result.play.motion?.kind, "collect");
        assert.equal(result.play.phase, "over");
        const balance = async (player: typeof d) =>
          (await expect<{ diamonds: number }>(player.request("auth/me")))
            .diamonds;
        assert.equal(await balance(d), 0);
        assert.equal(await balance(b), bot ? 0 : 15);
        if (bot)
          assert.equal(
            (await db.user.findUniqueOrThrow({ where: { id: state.ids[1] } }))
              .diamonds,
            0,
          );
        await expect(d.request(path + "/return", "POST", { gameId }));
        assert.equal(await balance(b), bot ? 0 : 15);
        await expect(d.cmd(code, "close"));
      },
    );
  await t.test("Таймер, места ботов, передача прав и закрытие", async () => {
    const { code } = await d.create({
      ...options("TEAM_2V2"),
      rulesetId: "kozel",
      settings: { turnTimeLimit: 5, rules: presets[0] },
    });
    const room = await expect(d.cmd(code, "bot", { seat: 1 }));
    const bot = room.players.find((p) => p.isBot)!;
    assert(bot.online && bot.isReady);
    await expect(b.cmd(code, "join"));
    await expect(b.cmd(code, "bot", { seat: 3 }), 403);
    await expect(d.cmd(code, "transfer-host", { userId: bot.id }), 409);
    await expect(d.cmd(code, "bot", { seat: 3 }));
    for (const p of [b, d])
      await expect(p.cmd(code, "ready", { isReady: true }));
    const started = await expect(d.cmd(code, "start"));
    assert(started.deadline);
    await delay(1850);
    const game = () =>
      expect<Room & { play: View }>(b.request("games/" + code));
    await db.game.update({
      where: { id: started.gameId! },
      data: { deadline: new Date(Date.now() - 100) },
    });
    await hub.recover();
    await until(async () => (await game()).play.step >= 1);
    const after = await expect(
      d.request("games/" + code + "/return", "POST", {
        gameId: started.gameId,
      }),
    );
    assert.equal(after.deadline, null);
    await expect(d.cmd(code, "leave"));
    assert.equal((await expect(b.request("lobbies/" + code))).hostId, b.id);
    await expect(b.cmd(code, "leave"));
    assert.equal(await db.user.findUnique({ where: { id: bot.id } }), null);
  });
  await t.test("Конкуренция за место и вход в разные комнаты", async () => {
    const x = await c.create(),
      y = await d.create({ ...options(), visibility: "UNLISTED" });
    const both = await Promise.all([
      a.cmd(x.code, "join"),
      a.cmd(y.code, "join"),
    ]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    const free = both[0].ok ? y : x;
    const last = await Promise.all([
      b.cmd(free.code, "join"),
      other.cmd(free.code, "join"),
    ]);
    assert.deepEqual(last.map((r) => r.status).sort(), [200, 409]);
    await expect(c.cmd(x.code, "close"));
    await expect(d.cmd(y.code, "close"));
  });
  await t.test(
    "Вкладки, события, отключение, восстановление и очистка после рестарта",
    async () => {
      const { code } = await b.create();
      await expect(c.cmd(code, "join"));
      const second = await b.connect();
      const messages: Room[] = [];
      c.socket.on("lobby:updated", (r) => messages.push(r));
      const r = await expect(b.cmd(code, "ready", { isReady: true }));
      await until(async () => messages.some((p) => p.revision === r.revision));
      b.socket.disconnect();
      await delay(120);
      const room = () => expect(c.request("lobbies/" + code));
      assert((await room()).players[0].online);
      second.disconnect();
      await until(async () => !(await room()).players[0].online);
      const again = await b.connect();
      await until(async () => (await room()).players[0].online);
      assert((await room()).players[0].isReady);
      assert.equal(messages.filter((p) => p.revision === r.revision).length, 1);
      again.disconnect();
      await until(async () => !(await room()).players[0].online);
      await db.lobbyPlayer.update({
        where: { userId: b.id },
        data: { disconnectedAt: new Date(0) },
      });
      await hub.recover();
      assert.equal((await room()).hostId, c.id);
      await expect(c.cmd(code, "close"));
      await expect(c.request("auth/logout", "POST"));
      await expect(c.request("auth/me"), 401);
    },
  );
});

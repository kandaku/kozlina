import { Prisma } from "@prisma/client";
import { dealMs, holdMs, collectMs, drawMs } from "../game/timing";
import { customAlphabet } from "nanoid";
import { z } from "zod";
import { db, Fault } from "./db";
import { matches, protect } from "./auth";
import { config } from "../game/core";
import { preview } from "../game/preview";
import { rules } from "../game/rules";
import { decide } from "../game/bot";
import {
  initial,
  apply,
  move,
  view,
  InvalidMove,
  GameState,
  canIntercept,
  knownPlays,
} from "../game/kozel";
import { isDeepStrictEqual } from "node:util";
import { modes, team } from "../game/modes";
import {
  options,
  password,
  Room,
  Listing,
  Current,
  winReward,
} from "../shared";

const generate = customAlphabet("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 6);
const include = {
  players: {
    include: {
      user: { select: { nickname: true, avatarId: true, cardSkin: true } },
    },
    orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
  },
  games: {
    where: { status: "PLAYING" },
    select: { id: true, deadline: true, cardSkins: true },
  },
} satisfies Prisma.LobbyInclude;
type Lobby = Prisma.LobbyGetPayload<{ include: typeof include }>;
type Tx = Prisma.TransactionClient;
export type Presence = (id: string) => boolean;
function conflict(msg: string): never {
  throw new Fault(409, msg);
}
function denied(): never {
  throw new Fault(403, "Недостаточно прав");
}
function missing(): never {
  throw new Fault(404, "Комната не найдена или закрыта");
}
function member(userId: string, seat: number, online: Presence) {
  return { userId, seat, disconnectedAt: online(userId) ? null : new Date() };
}
export function snapshot(l: Lobby): Room {
  if (l.status !== "WAITING" && l.status !== "PLAYING") missing();
  const {
    gameMode,
    rulesetId,
    rulesetVersion,
    settings,
    name,
    visibility,
    hostId,
    code,
    status,
    revision,
  } = l;
  const validated = config.parse({
    gameMode,
    rulesetId,
    rulesetVersion,
    settings,
  });
  return {
    ...validated,
    name,
    visibility,
    hostId,
    code,
    status,
    revision,
    gameId: l.games[0]?.id ?? null,
    deadline: l.games[0]?.deadline?.getTime() ?? null,
    players: l.players.map((p) => ({
      id: p.userId,
      nickname: p.user.nickname,
      avatarId: p.user.avatarId,
      cardSkin: l.games[0]
        ? (l.games[0].cardSkins[p.seat] ?? "classic")
        : p.user.cardSkin,
      seat: p.seat,
      isReady: p.isReady,
      isBot: p.isBot,
      online: p.isBot || !p.disconnectedAt,
      team: team(validated.gameMode, p.seat),
    })),
  };
}
export async function read(code: string, id: string, game = false) {
  const l = await db.lobby.findUnique({ where: { code }, include });
  if (!l || l.status === "CLOSED") missing();
  if (!l.players.some((p) => p.userId === id))
    throw new Fault(403, "Подтвердите вход в комнату", "NOT_MEMBER");
  if (game && l.status !== "PLAYING") conflict("Партия не начата");
  if (game && l.rulesetId === "kozel") {
    const r = snapshot(l);
    const record = await db.game.findUnique({
      where: { id: r.gameId! },
      select: { state: true, status: true },
    });
    if (record?.status !== "PLAYING") conflict("Партия завершена");
    return {
      ...r,
      serverTime: Date.now(),
      play: view(
        record.state as unknown as GameState,
        rules.parse(r.settings.rules),
        id,
      ),
    };
  }
  return snapshot(l);
}
export async function current(userId: string): Promise<Current> {
  const result = await db.lobbyPlayer.findUnique({
    where: { userId },
    select: { lobby: { select: { code: true, status: true } } },
  });
  const l = result?.lobby;
  return l && (l.status === "WAITING" || l.status === "PLAYING")
    ? { code: l.code, status: l.status }
    : null;
}
export async function list(): Promise<Listing[]> {
  const rows = await db.lobby.findMany({
    where: { visibility: "PUBLIC", status: { in: ["WAITING", "PLAYING"] } },
    orderBy: { createdAt: "desc" },
    select: {
      name: true,
      host: { select: { nickname: true } },
      code: true,
      status: true,
      gameMode: true,
      rulesetId: true,
      _count: { select: { players: true } },
    },
  });
  return rows.map(({ _count, host, gameMode, ...l }) => ({
    ...l,
    gameMode: config.shape.gameMode.parse(gameMode),
    host: host.nickname,
    count: _count.players,
  }));
}
async function settings(input: unknown, old?: Lobby) {
  const { password, ...data } = options.parse(input);
  let passwordHash = null;
  if (data.visibility === "PRIVATE") {
    passwordHash = password ? await protect(password) : old?.passwordHash;
    if (!passwordHash) throw new Fault(400, "Укажите пароль комнаты");
  }
  return { ...data, passwordHash };
}
export async function create(id: string, input: unknown, online: Presence) {
  const data = await settings(input);
  for (let i = 0; i < 5; i++) {
    try {
      const l = await db.lobby.create({
        data: {
          ...data,
          code: generate(),
          hostId: id,
          players: { create: member(id, 0, online) },
        },
        include,
      });
      return snapshot(l);
    } catch (e) {
      if (!(
        e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
      ))
        throw e;
      if (await current(id)) conflict("Вы уже в другой комнате");
    }
  }
  conflict("Не удалось подобрать код. Попробуйте ещё раз");
}
export const commands = [
  "bot",
  "join",
  "ready",
  "seat",
  "settings",
  "transfer-host",
  "kick",
  "leave",
  "close",
  "start",
  "finish-preview",
  "move",
  "return",
] as const;
export type Command =
  (typeof commands)[number] | "presence" | "rename" | "tick" | "expire";
export const idleLimit = 60 * 60 * 1000;
export type Change = {
  rewarded?: string[];
  room: Room | null;
  removed: string[];
  reason: string;
  publicChanged: boolean;
  unchanged?: boolean;
};
function canStart(r: Room, online: Presence) {
  const mode = modes[r.gameMode];
  if (r.players.length !== mode.playerCount)
    conflict("Дождитесь заполнения стола");
  const seats = new Set(r.players.map((p) => p.seat));
  for (let i = 0; i < mode.playerCount; i++)
    if (!seats.has(i)) conflict("Проверьте рассадку игроков");
  if (r.players.some((p) => !p.isBot && (!p.online || !online(p.id))))
    conflict("Не все игроки подключены");
  if (r.players.some((p) => !p.isReady)) conflict("Не все игроки готовы");
}
async function remove(tx: Tx, l: Lobby, ids: string[]) {
  const remaining = l.players.filter(
    (p) => !p.isBot && !ids.includes(p.userId),
  );
  const bots = l.players
    .filter((p) => p.isBot && (!remaining.length || ids.includes(p.userId)))
    .map((p) => p.userId);
  await tx.lobbyPlayer.deleteMany({
    where: { lobbyId: l.id, userId: { in: [...ids, ...bots] } },
  });
  if (bots.length) await tx.user.deleteMany({ where: { id: { in: bots } } });
  if (!remaining.length) return { status: "CLOSED" as const };
  if (ids.includes(l.hostId)) return { hostId: remaining[0].userId };
  return {};
}
function autoSeat(s: GameState, r: Room) {
  const settings = rules.parse(r.settings.rules);
  const intercept = r.players.find(
    (p) => p.isBot && canIntercept(s, settings, p.seat),
  );
  return intercept?.seat ?? s.turn;
}
function deadline(s: GameState, r: Room) {
  if (s.phase !== "play" && s.phase !== "choose") return null;
  const acting = autoSeat(s, r);
  const bot = r.players.some((p) => p.seat === acting && p.isBot);
  const delay = bot ? 1200 : (r.settings.turnTimeLimit ?? 0) * 1000;
  return delay ? new Date((s.motion?.until ?? Date.now()) + delay) : null;
}
async function advance(
  tx: Tx,
  r: Room,
  id: string,
  input: unknown,
  step?: number,
) {
  const automatic = step === undefined;
  const gameId = r.gameId!;
  const record = await tx.game.findUniqueOrThrow({
    where: { id: gameId },
    select: { state: true },
  });
  const state = record.state as unknown as GameState;
  if (state.phase === "over") conflict("Партия уже завершена");
  if (state.motion && Date.now() < state.motion.until)
    conflict("Дождитесь окончания раздачи или сбора взятки");
  if (!automatic && state.step !== step)
    conflict("Стол уже изменился. Проверьте ход.");
  const settings = rules.parse(r.settings.rules);
  const actor = automatic ? state.ids[autoSeat(state, r)] : id;
  const timedOut = automatic && !r.players.find((p) => p.id === actor)?.isBot;
  const command =
    timedOut &&
    settings.shaha &&
    state.trick[0]?.seat === state.turn &&
    (!state.intercepted || state.trick.length === 4)
      ? { type: "finishLead" as const }
      : automatic
        ? decide(
            view(state, settings, actor),
            settings,
            state.sides,
            knownPlays(state, actor),
          )
        : move.parse(input);
  const stock = state.stock.length;
  try {
    apply(state, settings, actor, command);
  } catch (e) {
    if (e instanceof InvalidMove) conflict(e.message);
    throw e;
  }
  state.autoSeat = timedOut ? state.ids.indexOf(actor) : null;
  const draw = state.stock.length < stock;
  state.motion =
    command.type === "next"
      ? { kind: "deal", until: Date.now() + dealMs, draw: false }
      : (command.type === "play" ||
            command.type === "bundle" ||
            command.type === "discardOpen" ||
            command.type === "cover") &&
          !state.trick.length
        ? {
            kind: "collect",
            until: Date.now() + holdMs + collectMs + (draw ? drawMs : 0),
            draw,
          }
        : null;
  const partial =
    command.type === "undoDefense" ||
    !!state.defense ||
    command.type === "undoLead" ||
    (command.type === "play" && !!settings.shaha);
  // A manual placement or undo never buys extra thinking time.
  const nextDeadline = partial
    ? automatic
      ? new Date(Date.now() + 850)
      : r.deadline === null
        ? null
        : new Date(r.deadline)
    : deadline(state, r);
  await tx.game.update({
    where: { id: gameId },
    data: { state, deadline: nextDeadline },
  });
  // Only the move that finishes the match pays out, under the lobby row lock.
  return awardWinners(tx, state);
}
async function awardWinners(tx: Tx, state: GameState) {
  if (state.phase !== "over" || state.winners.length === state.score.length)
    return [];
  const ids = state.ids.filter((_, seat) =>
    state.winners.includes(state.sides[seat]),
  );
  const winners = await tx.user.updateManyAndReturn({
    where: { id: { in: ids }, isBot: false },
    data: { diamonds: { increment: winReward } },
    select: { id: true },
  });
  return winners.map((p) => p.id);
}
export async function change(
  code: string,
  id: string,
  action: Command,
  input: unknown,
  online: Presence,
): Promise<Change | undefined> {
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Lobby" WHERE code=${code} FOR UPDATE`;
      const l = await tx.lobby.findUnique({ where: { code }, include });
      if (!l || l.status === "CLOSED") missing();
      const r = snapshot(l);
      const me = l.players.find((p) => p.userId === id);
      const lobbyId = l.id;
      const capacity = modes[r.gameMode].playerCount;
      const data: Prisma.LobbyUncheckedUpdateInput = {
        revision: { increment: 1 },
      };
      let reset = false,
        rewarded: string[] = [],
        removed: string[] = [],
        reason = "Вы вышли из лобби";
      const waiting = l.status === "WAITING";
      if (action === "expire") {
        // Check again under the same row lock as moves and joins.
        if (Date.now() - l.lastActivityAt.getTime() < idleLimit) return;
        removed = l.players.map((p) => p.userId);
        reason = "Комната закрыта после часа без действий игроков.";
        data.status = "CLOSED";
        await tx.game.updateMany({
          where: { lobbyId, status: "PLAYING" },
          data: { status: "FINISHED", finishedAt: new Date(), deadline: null },
        });
      } else if (action === "tick") {
        if (
          !r.deadline ||
          r.deadline !== input ||
          r.deadline > Date.now() ||
          r.rulesetId !== "kozel"
        )
          return;
        rewarded = await advance(tx, r, id, null);
      } else if (action === "presence") {
        let dirty = false;
        for (const p of l.players) {
          if (p.isBot) continue;
          const connected = online(p.userId);
          if (connected === Boolean(p.disconnectedAt)) {
            await tx.lobbyPlayer.update({
              where: { id: p.id },
              data: { disconnectedAt: connected ? null : new Date() },
            });
            dirty = true;
          } else if (
            waiting &&
            !connected &&
            p.disconnectedAt &&
            Date.now() - p.disconnectedAt.getTime() >=
              r.settings.reconnectTimeout * 1000
          ) {
            removed.push(p.userId);
          }
        }
        if (!dirty && !removed.length) return;
        reset = removed.length > 0;
        reason = "Время переподключения истекло";
      } else if (action === "join") {
        if (me)
          return {
            room: r,
            removed,
            reason,
            publicChanged: false,
            unchanged: true,
          };
        if (!waiting) conflict("Партия уже началась");
        if (await tx.lobbyPlayer.findUnique({ where: { userId: id } }))
          conflict("Вы уже в другой комнате");
        if (l.players.length >= capacity) conflict("Нет свободных мест");
        const attempt = z.strictObject({ password }).parse(input).password;
        if (
          l.passwordHash &&
          (!attempt || !(await matches(attempt, l.passwordHash)))
        )
          throw new Fault(
            403,
            attempt ? "Неверный пароль" : "Введите пароль",
            "PASSWORD",
          );
        let seat = 0;
        while (l.players.some((p) => p.seat === seat)) seat++;
        await tx.lobbyPlayer.create({
          data: { lobbyId, ...member(id, seat, online) },
        });
        reset = true;
      } else {
        if (!me) denied();
        if (
          !["ready", "seat", "leave", "rename", "move"].includes(action) &&
          l.hostId !== id
        )
          denied();
        if (
          !waiting &&
          !["finish-preview", "return", "move", "rename"].includes(action)
        )
          conflict("Партия уже началась");
        switch (action) {
          case "bot": {
            if (r.rulesetId !== "kozel") conflict("Выберите игру с картами");
            const { seat } = z
              .strictObject({ seat: z.number().int().min(0).lt(capacity) })
              .parse(input);
            if (l.players.some((p) => p.seat === seat))
              conflict("Место уже занято");
            const nickname =
              ["Бот Лис", "Бот Филин", "Бот Рысь", "Бот Ворон"].find(
                (n) => !l.players.some((p) => p.isBot && p.user.nickname === n),
              ) ?? "Бот " + seat;
            await tx.lobbyPlayer.create({
              data: {
                lobby: { connect: { id: lobbyId } },
                user: { create: { nickname, isBot: true } },
                seat,
                isBot: true,
                isReady: true,
                disconnectedAt: null,
              },
            });
            reset = true;
            break;
          }
          case "ready": {
            const { isReady } = z
              .strictObject({ isReady: z.boolean() })
              .parse(input);
            if (me.isReady === isReady)
              return {
                room: r,
                removed,
                reason,
                publicChanged: false,
                unchanged: true,
              };
            await tx.lobbyPlayer.update({
              where: { id: me.id },
              data: { isReady },
            });
            break;
          }
          case "seat": {
            const { seat } = z
              .strictObject({ seat: z.number().int().min(0).lt(capacity) })
              .parse(input);
            if (l.players.some((p) => p.seat === seat))
              conflict("Место уже занято");
            await tx.lobbyPlayer.update({
              where: { id: me.id },
              data: { seat },
            });
            reset = true;
            break;
          }
          case "settings": {
            const next = await settings(input, l);
            if (next.rulesetId !== "kozel" && l.players.some((p) => p.isBot))
              conflict("Сначала уберите ботов");
            if (modes[next.gameMode].playerCount < l.players.length)
              conflict("Слишком много участников для этого формата");
            if (next.gameMode !== r.gameMode) {
              const ordered = [...l.players].sort((a, b) => a.seat - b.seat);
              for (const [seat, p] of ordered.entries())
                if (seat !== p.seat)
                  await tx.lobbyPlayer.update({
                    where: { id: p.id },
                    data: { seat },
                  });
            }
            reset =
              next.gameMode !== r.gameMode ||
              next.rulesetId !== r.rulesetId ||
              next.rulesetVersion !== r.rulesetVersion ||
              !isDeepStrictEqual(r.settings, next.settings);
            Object.assign(data, next);
            break;
          }
          case "kick":
          case "transfer-host": {
            const { userId } = z
              .strictObject({ userId: z.string().uuid() })
              .parse(input);
            if (userId === id || !l.players.some((p) => p.userId === userId))
              conflict("Выберите другого участника");
            if (action === "kick") {
              removed = [userId];
              reason = "Владелец исключил вас из комнаты";
            } else {
              if (l.players.some((p) => p.userId === userId && p.isBot))
                conflict("Бот не может владеть комнатой");
              data.hostId = userId;
            }
            break;
          }
          case "leave":
            removed = [id];
            break;
          case "close":
            removed = l.players.map((p) => p.userId);
            reason = "Владелец закрыл комнату";
            break;
          case "start": {
            canStart(r, online);
            const { gameMode, rulesetId, rulesetVersion, settings } = r;
            const players = r.players.map(
              ({ id, nickname, team, seat, isBot }) => ({
                isBot,
                id,
                nickname,
                team,
                seat,
              }),
            );
            const state =
              rulesetId === "kozel"
                ? initial(players, rules.parse(settings.rules))
                : preview.engine.initial(players, {});
            if ("turn" in state)
              state.motion = {
                kind: "deal",
                until: Date.now() + dealMs,
                draw: false,
              };
            await tx.game.create({
              data: {
                lobbyId,
                gameMode,
                cardSkins: [...r.players]
                  .sort((a, b) => a.seat - b.seat)
                  .map((p) => p.cardSkin),
                rulesetId,
                rulesetVersion,
                config: {
                  gameMode,
                  rulesetId,
                  rulesetVersion,
                  settings,
                  players,
                  mode: modes[gameMode],
                },
                state,
                deadline: "turn" in state ? deadline(state, r) : null,
              },
            });
            data.status = "PLAYING";
            break;
          }
          case "move": {
            const {
              gameId,
              step,
              action: command,
            } = z
              .strictObject({
                gameId: z.string().uuid(),
                step: z.number().int().nonnegative(),
                action: move,
              })
              .parse(input);
            if (waiting || r.rulesetId !== "kozel" || gameId !== r.gameId)
              conflict("Партия недоступна");
            if (r.deadline && Date.now() >= r.deadline)
              conflict("Время хода истекло");
            rewarded = await advance(tx, r, id, command, step);
            break;
          }
          case "return":
          case "finish-preview": {
            if ((action === "finish-preview") !== (r.rulesetId === "preview"))
              conflict("Неверный режим игры");
            const { gameId } = z
              .strictObject({ gameId: z.string().uuid() })
              .parse(input);
            if (waiting || gameId !== r.gameId)
              conflict("Партия уже завершена");
            await tx.game.update({
              where: { id: gameId },
              data: {
                status: "FINISHED",
                finishedAt: new Date(),
                deadline: null,
              },
            });
            data.status = "WAITING";
            reset = true;
            break;
          }
        }
      }
      if (!["tick", "presence", "expire", "rename"].includes(action))
        data.lastActivityAt = new Date();
      if (removed.length) Object.assign(data, await remove(tx, l, removed));
      if (reset || removed.length)
        await tx.lobbyPlayer.updateMany({
          where: { lobbyId, isReady: true, isBot: false },
          data: { isReady: false },
        });
      const updated = await tx.lobby.update({
        where: { id: l.id },
        data,
        include,
      });
      const room = updated.status === "CLOSED" ? null : snapshot(updated);
      const publicChanged =
        (l.visibility === "PUBLIC" || updated.visibility === "PUBLIC") &&
        (!!removed.length ||
          !["ready", "seat", "presence", "move", "tick"].includes(action));
      return { room, removed, reason, publicChanged, rewarded };
    },
    { timeout: 15000, maxWait: 10000 },
  );
}

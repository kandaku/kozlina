import { history, postMessage } from "./chat";
import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { thumbnail } from "./avatar";
import { z } from "zod";
import { profile, roomCode, ApiError, skinIds, skinPrice } from "../shared";
import { legacyPresets } from "../game/core";
import { GameConflict } from "../game/engine";
import {
  cookie,
  authenticate,
  accountSelect,
  nicknameKey,
  session,
  unauthorized,
} from "./auth";
import { db, Fault } from "./db";
import { change, commands, create, current, list, read } from "./lobby";
import type { Hub } from "./realtime";
const buckets = new Map<string, { until: number; count: number }>();
function limit(key: string, max: number) {
  const now = Date.now();
  if (buckets.size > 5000)
    for (const [k, b] of buckets) if (b.until < now) buckets.delete(k);
  let b = buckets.get(key);
  if (!b || b.until < now) {
    b = { until: now + 60000, count: 0 };
    buckets.set(key, b);
  }
  if (++b.count > max)
    throw new Fault(429, "Слишком много попыток. Подождите минуту.");
}
const json = (value: unknown, status = 200, header?: string) =>
  Response.json(value, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(header ? { "Set-Cookie": header } : {}),
    },
  });
const pictures = new Map<string, Uint8Array<ArrayBuffer>>();
async function body(req: Request, max = 8192) {
  if (!req.body) return {};
  const reader = req.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      throw new Fault(413, "Запрос слишком большой");
    }
    chunks.push(value);
  }
  return size ? JSON.parse(Buffer.concat(chunks).toString()) : {};
}
async function route(req: Request, hub: Hub, origin: string) {
  const path = new URL(req.url).pathname.slice(5);
  const method = req.method;
  const key = method + " " + path;
  if (key === "GET health") return json({ ok: true });
  const ip =
    req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";
  if (method !== "GET") {
    if (
      req.headers.get("origin") !== origin ||
      req.headers.get("x-kozel") !== "1"
    )
      throw new Fault(403, "Недопустимый источник запроса");
    limit("write:" + ip, 180);
  }
  const s = await session(req.headers.get("cookie") ?? undefined);
  if (key === "POST auth/register" || key === "POST auth/login") {
    if (s) throw new Fault(409, "Сначала выйдите из текущего аккаунта.");
    limit("auth:" + ip, 20);
    const { nickname, password } = profile
      .extend({ password: z.string() })
      .parse(await body(req));
    const register = path === "auth/register";
    const result = await authenticate(nickname, password, register);
    return json(result.user, register ? 201 : 200, result.header);
  }
  if (!s) unauthorized();
  const id = s.userId;
  if (path.startsWith("chat/")) {
    const gameId = z.uuid().parse(path.slice(5));
    if (method === "GET") return json(await history(gameId, id));
    if (method === "POST") {
      limit("chat:" + id, 40);
      const text = z
        .string()
        .trim()
        .min(1)
        .max(500)
        .regex(/^[^\0]+$/)
        .parse(await body(req));
      return json(await postMessage(hub, gameId, id, text), 201);
    }
    throw new Fault(405, "Метод недоступен");
  }
  if (method === "GET" && path.startsWith("avatars/")) {
    const avatarId = z.uuid().parse(path.slice(8));
    let bytes = pictures.get(avatarId);
    if (!bytes) {
      const row = await db.user.findUnique({
        where: { avatarId },
        select: { avatar: true },
      });
      if (!row?.avatar) throw new Fault(404, "Аватар не найден");
      bytes = new Uint8Array(row.avatar);
      if (pictures.size >= 128) pictures.delete(pictures.keys().next().value!);
      pictures.set(avatarId, bytes);
    }
    return new Response(bytes, {
      headers: {
        "Content-Type": "image/webp",
        "Cache-Control": "private, max-age=86400, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  if (key === "POST auth/avatar") {
    limit("avatar:" + id, 12);
    const input = z.string().parse(await body(req, 7 * 1024 * 1024));
    const image = await thumbnail(input);
    return json("data:image/webp;base64," + image.toString("base64"));
  }
  if (path === "presets") {
    if (method === "POST" || method === "DELETE") {
      const membership = await db.lobbyPlayer.findUnique({
        where: { userId: id },
        select: { lobby: { select: { hostId: true } } },
      });
      if (membership && membership.lobby.hostId !== id)
        throw new Fault(403, "Только владелец может менять варианты");
      const input = await body(req);
      if (method === "POST") {
        const value = legacyPresets.rules.parse(input);
        const key = { userId: id, name: value.name };
        await db.preset.upsert({
          where: { userId_name: key },
          create: { ...key, rules: value },
          update: { rules: value },
        });
      } else {
        const name = legacyPresets.name.parse(input?.name);
        await db.preset.deleteMany({ where: { userId: id, name } });
      }
    } else if (method !== "GET") throw new Fault(405, "Метод недоступен");
    return json(
      (
        await db.preset.findMany({
          where: { userId: id },
          select: { rules: true },
          orderBy: { name: "asc" },
        })
      ).map((p) => p.rules),
    );
  }
  if (key === "GET auth/me") return json(s.user);
  if (key === "POST auth/card") {
    const { skin, buy } = z
      .strictObject({ skin: z.enum(skinIds), buy: z.boolean() })
      .parse(await body(req));
    const owned = { ownedSkins: { has: skin } };
    // Test ownership and funds in the write itself, even with multiple tabs.
    const [account] = await db.user.updateManyAndReturn({
      where: {
        id,
        isBot: false,
        ...(buy ? { NOT: owned, diamonds: { gte: skinPrice } } : owned),
      },
      data: {
        cardSkin: skin,
        ...(buy
          ? { diamonds: { decrement: skinPrice }, ownedSkins: { push: skin } }
          : {}),
      },
      select: accountSelect,
    });
    if (!account)
      throw new Fault(
        409,
        buy
          ? "Недостаточно алмазов или оформление уже куплено."
          : "Сначала купите это оформление.",
      );
    hub.account(id);
    return json(account);
  }
  if (key === "POST auth/logout") {
    if ((await current(id))?.status === "PLAYING")
      throw new Fault(409, "Сначала завершите партию");
    await db.session.deleteMany({ where: { id: s.id } });
    hub.end(s.id);
    return json(null, 200, cookie());
  }
  if (key === "PATCH auth/me") {
    const { avatar, nickname } = profile
      .extend({
        avatar: z
          .string()
          .startsWith("data:image/webp;base64,")
          .nullable()
          .optional(),
      })
      .parse(await body(req, 40000));
    const picture =
      avatar === undefined
        ? {}
        : avatar === null
          ? { avatar: null, avatarId: null }
          : {
              avatar: new Uint8Array(await thumbnail(avatar)),
              avatarId: randomUUID(),
            };
    const updated = await db.user.update({
      where: { id },
      data: { nickname, nicknameKey: nicknameKey(nickname), ...picture },
      select: accountSelect,
    });
    if (avatar !== undefined && s.user.avatarId)
      pictures.delete(s.user.avatarId);
    hub.account(id);
    const l = await current(id);
    if (l) {
      const c = await change(l.code, id, "rename", {}, hub.online);
      if (c) hub.publish(l.code, c);
    }
    return json(updated);
  }
  if (key === "GET lobbies") return json(await list());
  if (key === "GET lobbies/current") return json(await current(id));
  if (key === "POST lobbies") {
    limit("create:" + ip, 15);
    limit("create:" + id, 6);
    const room = await create(id, await body(req), hub.online);
    hub.publish(room.code, {
      room,
      removed: [],
      reason: "",
      publicChanged: room.visibility === "PUBLIC",
    });
    return json(room, 201);
  }
  const match = /^(games|lobbies)\/([^/]+)(?:\/([a-z-]+))?$/.exec(path);
  if (!match) throw new Fault(404, "Адрес не найден");
  const code = roomCode.parse(match[2]);
  const game = match[1] === "games";
  if (!match[3] && method === "GET") return json(await read(code, id, game));
  const action = z.enum(commands).parse(match[3] ?? "close");
  const expected =
    action === "close" ? "DELETE" : action === "settings" ? "PATCH" : "POST";
  if (
    method !== expected ||
    game !== ["move", "return", "finish-preview"].includes(action)
  )
    throw new Fault(405, "Метод недоступен");
  const input = await body(req);
  if (action === "join") {
    limit("join:" + ip, 40);
    limit("join:" + id, 20);
    if (input?.password) {
      limit("pass:" + ip, 12);
      limit("pass:" + id, 6);
    }
  }
  const c = await change(code, id, action, input, hub.online);
  if (c && !c.unchanged) hub.publish(code, c);
  return json(c?.removed.includes(id) ? null : (c?.room ?? null));
}
export function api(hub: Hub, origin: string) {
  return async (req: Request) => {
    try {
      return await route(req, hub, origin);
    } catch (error) {
      let e = new Fault(503, "Сервер временно недоступен. Повторите попытку.");
      if (error instanceof Fault) e = error;
      else if (error instanceof GameConflict) e = new Fault(409, error.message);
      else if (error instanceof z.ZodError || error instanceof SyntaxError)
        e = new Fault(
          400,
          "Проверьте код, имя и настройки. Недопустимые данные.",
        );
      else if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        e = new Fault(
          409,
          new URL(req.url).pathname.startsWith("/api/auth/")
            ? "Этот никнейм уже занят."
            : "Место занято или вы уже в комнате",
        );
      else
        console.error("API", error instanceof Error ? error.name : "unknown");
      return json(
        { error: { message: e.message, code: e.code } } satisfies ApiError,
        e.status,
      );
    }
  };
}

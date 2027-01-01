import { ruleset } from "../game/core";
import { Server } from "socket.io";
import type { Server as Http } from "node:http";
import {
  reactions,
  type PlayerEvents,
  type Events,
  type ChatMessage,
  type Room,
} from "../shared";
import { session } from "./auth";
import { db, Fault } from "./db";
import { change, Change, current, read, idleLimit } from "./lobby";

export function realtime(http: Http, origin: string) {
  const io = new Server<
    PlayerEvents,
    Events,
    Record<string, never>,
    { uid: string; sid: string; expires: number }
  >(http, {
    maxHttpBufferSize: 16384,
    allowRequest: (req, done) => done(null, req.headers.origin === origin),
  });
  const online = (id: string) =>
    !!io.sockets.adapter.rooms.get("user:" + id)?.size;
  const reconnects = new Map<string, NodeJS.Timeout>();
  type Deadline = { at: number; timer: NodeJS.Timeout };
  const deadlines = {
    tick: new Map<string, Deadline>(),
    expire: new Map<string, Deadline>(),
  };
  // Only one timer of each kind per room. A presence event must not reset it.
  function arm(
    code: string,
    action: keyof typeof deadlines,
    at: number | null,
    retry = 0,
  ) {
    const queue = deadlines[action];
    const old = queue.get(code);
    if (old?.at === at) return;
    clearTimeout(old?.timer);
    queue.delete(code);
    if (stopped || at === null) return;
    const timer = setTimeout(
      async () => {
        queue.delete(code);
        if (Date.now() < at) return arm(code, action, at);
        try {
          const c = await change(code, "", action, at, online);
          if (c) publish(code, c);
        } catch (e) {
          if (!(e instanceof Fault) && !queue.has(code))
            arm(code, action, at, action === "tick" ? 2000 : 5000);
        }
      },
      Math.max(retry, at - Date.now()),
    );
    queue.set(code, { at, timer });
  }
  const versions = new Map<string, number>();
  const games = new Map<string, string>();
  function rememberGame(r: Room) {
    if (r.gameId && ruleset(r.rulesetId).reactions) games.set(r.code, r.gameId);
    else games.delete(r.code);
  }
  let stopped = false;
  function schedule(code: string, ms: number) {
    clearTimeout(reconnects.get(code));
    if (stopped) return;
    reconnects.set(
      code,
      setTimeout(() => {
        reconnects.delete(code);
        void reconcile(code);
      }, ms),
    );
  }
  function publish(code: string, c: Change) {
    for (const id of c.turn?.rewarded ?? [])
      io.to("user:" + id).emit("account:updated");
    const channel = "lobby:" + code;
    if (c.publicChanged) io.emit("lobbies:updated");
    for (const uid of c.removed) {
      io.in("user:" + uid).socketsLeave(channel);
      io.to("user:" + uid).emit("lobby:removed", code, c.reason);
    }
    const r = c.room;
    if (!r) {
      arm(code, "tick", null);
      arm(code, "expire", null);
      io.in(channel).socketsLeave(channel);
      clearTimeout(reconnects.get(code));
      reconnects.delete(code);
      versions.delete(code);
      games.delete(code);
      return;
    }
    if ((versions.get(code) ?? 0) > r.revision) return;
    versions.set(code, r.revision);
    rememberGame(r);
    arm(code, "expire", c.idleAt ?? Date.now() + idleLimit);
    arm(code, "tick", r.deadline);
    const allowed = new Set(r.players.map((p) => p.id));
    for (const sid of io.sockets.adapter.rooms.get(channel) ?? []) {
      const socket = io.sockets.sockets.get(sid);
      if (socket && !allowed.has(socket.data.uid)) socket.leave(channel);
    }
    for (const p of r.players) io.in("user:" + p.id).socketsJoin(channel);
    if (c.turn) {
      const serverTime = Date.now();
      for (const [id, play] of c.turn.views) {
        io.to("user:" + id).emit("lobby:updated", r, { play, serverTime });
      }
    } else io.to(channel).emit("lobby:updated", r);
    if (
      r.players.some(
        (p) =>
          !p.isBot &&
          (online(p.id) !== p.online || (!p.online && r.status === "WAITING")),
      )
    )
      schedule(code, 1000);
  }
  async function reconcile(code: string) {
    try {
      const c = await change(code, "", "presence", {}, online);
      if (c) publish(code, c);
      const away = await db.lobbyPlayer.findMany({
        where: {
          lobby: { code, status: "WAITING" },
          disconnectedAt: { not: null },
        },
        select: { disconnectedAt: true, lobby: { select: { settings: true } } },
      });
      if (away.length) {
        const deadline = Math.min(
          ...away.map(
            (p) =>
              p.disconnectedAt!.getTime() +
              (p.lobby.settings as Room["settings"]).reconnectTimeout * 1000,
          ),
        );
        schedule(code, Math.max(100, deadline - Date.now()));
      }
    } catch (e) {
      if (!(e instanceof Fault)) schedule(code, 5000);
    }
  }
  async function sync(uid: string, socketId?: string) {
    try {
      const l = await current(uid);
      if (!l) return;
      const c = await change(l.code, "", "presence", {}, online);
      if (c) publish(l.code, c);
      else if (socketId && io.sockets.sockets.has(socketId)) {
        const r = await read(l.code, uid);
        if ((versions.get(l.code) ?? 0) <= r.revision) {
          rememberGame(r);
          io.in(socketId).socketsJoin("lobby:" + l.code);
          io.to(socketId).emit("lobby:updated", r);
        }
      }
    } catch (e) {
      if (!stopped && !(e instanceof Fault))
        setTimeout(() => void sync(uid, socketId), 5000).unref();
    }
  }
  function end(sid: string) {
    io.to("session:" + sid).emit("session:end");
    io.in("session:" + sid).disconnectSockets(true);
  }
  io.use(async (socket, next) => {
    try {
      const s = await session(socket.request.headers.cookie);
      if (!s) return next(new Error("AUTH"));
      socket.data = {
        uid: s.userId,
        sid: s.id,
        expires: s.expiresAt.getTime(),
      };
      next();
    } catch {
      next(new Error("DB"));
    }
  });
  io.on("connection", (socket) => {
    const { uid, sid } = socket.data;
    socket.join(["user:" + uid, "session:" + sid]);
    let nextReaction = 0;
    socket.on("game:react", (gameId, reaction) => {
      if (
        Date.now() < nextReaction ||
        typeof gameId !== "string" ||
        typeof reaction !== "string" ||
        !Object.hasOwn(reactions, reaction)
      )
        return;
      for (const channel of socket.rooms) {
        if (
          !channel.startsWith("lobby:") ||
          games.get(channel.slice(6)) !== gameId
        )
          continue;
        nextReaction = Date.now() + 1000;
        io.to(channel).emit("game:reaction", gameId, uid, reaction);
        break;
      }
    });
    void sync(uid, socket.id);
    let timer: NodeJS.Timeout;
    function expire() {
      const remaining = socket.data.expires - Date.now();
      if (remaining <= 0) end(sid);
      else timer = setTimeout(expire, Math.min(remaining, 2147483647));
    }
    socket.on("disconnect", () => {
      clearTimeout(timer);
      if (!stopped && !online(uid)) void sync(uid);
    });
    expire();
  });
  async function expireIdle() {
    const rooms = await db.lobby.findMany({
      where: {
        status: { in: ["WAITING", "PLAYING"] },
        lastActivityAt: { lte: new Date(Date.now() - idleLimit) },
      },
      select: { code: true },
    });
    for (const { code } of rooms) {
      if (stopped) return;
      try {
        const c = await change(code, "", "expire", {}, online);
        if (c) publish(code, c);
      } catch (e) {
        if (!(e instanceof Fault)) throw e;
      }
    }
  }
  async function recover() {
    try {
      await expireIdle();
      await db.lobbyPlayer.updateMany({
        where: { disconnectedAt: null, isBot: false },
        data: { disconnectedAt: new Date() },
      });
      const rooms = await db.lobby.findMany({
        where: { status: { in: ["WAITING", "PLAYING"] } },
        select: { code: true, lastActivityAt: true },
      });
      for (const { code, lastActivityAt } of rooms) {
        arm(code, "expire", lastActivityAt.getTime() + idleLimit);
        await reconcile(code);
      }
      const active = await db.game.findMany({
        where: { status: "PLAYING", deadline: { not: null } },
        select: { deadline: true, lobby: { select: { code: true } } },
      });
      for (const game of active)
        if (!deadlines.tick.has(game.lobby.code))
          arm(game.lobby.code, "tick", game.deadline!.getTime());
      await db.session.deleteMany({
        where: { expiresAt: { lte: new Date() } },
      });
    } catch {
      if (!stopped) setTimeout(() => void recover(), 5000).unref();
    }
  }
  const cleanup = setInterval(() => {
    if (!io.engine.clientsCount) return;
    void db.session
      .deleteMany({ where: { expiresAt: { lte: new Date() } } })
      .catch(() => {});
  }, 3600000);
  return {
    online,
    publish,
    end,
    recover,
    expireIdle,
    chat: (ids: string[], message: ChatMessage) =>
      io.to(ids.map((id) => "user:" + id)).emit("chat:message", message),
    account: (id: string) => io.to("user:" + id).emit("account:updated"),
    close: async () => {
      stopped = true;
      for (const queue of Object.values(deadlines))
        for (const { timer } of queue.values()) clearTimeout(timer);
      clearInterval(cleanup);
      for (const t of reconnects.values()) clearTimeout(t);
      await io.close();
    },
  };
}
export type Hub = ReturnType<typeof realtime>;

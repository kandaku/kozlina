"use client";
import { useEffect, useState, useRef, useCallback } from "react";
import { usePathname } from "next/navigation";
import { io, Socket } from "socket.io-client";
import {
  Club,
  Copy,
  Link2,
  Settings2,
  X,
  LogOut,
  Gem,
  ArrowLeft,
} from "lucide-react";
import {
  Room,
  Account as User,
  PlayerEvents,
  Events,
  Listing,
  ApiError,
  privacy,
  Player,
} from "../shared";
import { modes } from "../game/modes";
import { rulesets } from "../game/core";
import Home, { Cards } from "./Home";
import Settings from "./Settings";
import Table from "./Table";
import Guide from "./Guide";
import { Bot } from "lucide-react";
import Match from "./Match";
import Avatar from "./Avatar";
import { CardShop } from "./PlayerCard";
import { Summary } from "./Variants";
import { rules } from "../game/rules";

class Failure extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
  }
}
async function request<T>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const res = await fetch("/api/" + path, {
    method,
    headers: { "X-Kozel": "1", "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const result = await res.json();
  if (!res.ok) {
    const { error } = result as ApiError;
    throw new Failure(error.message, error.code, res.status);
  }
  return result;
}
function go(path: string, replace = false) {
  if (location.pathname !== path)
    window.history[replace ? "replaceState" : "pushState"](null, "", path);
}
const route = (r: Room) =>
  (r.status === "PLAYING" ? "/game/" : "/lobby/") + r.code;
type Modal =
  "profile" | "create" | "settings" | "password" | "player" | "confirm" | null;
export default function Client() {
  const path = usePathname();
  const [, section, raw] = path.split("/");
  const code = raw?.toUpperCase();
  const [user, setUser] = useState<User | null>();
  const [register, setRegister] = useState(false);
  const [avatar, setAvatar] = useState<string | null>();
  const [link, setLink] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [rows, setRows] = useState<Listing[]>([]);
  const [busy, lock] = useState(false);
  const [connected, online] = useState(false);
  const [notice, tell] = useState("");
  const [modal, open] = useState<Modal>(null);
  const [shop, showShop] = useState(false);
  const [target, pick] = useState<Player>();
  const [question, ask] = useState({ label: "", action: "", userId: "" });
  const [pending, invite] = useState("");
  const uid = user?.id;
  const connection = useRef<Socket<Events, PlayerEvents> | null>(null);
  const seq = useRef(0);
  const listing = useCallback(async () => {
    const n = ++seq.current;
    const rows = await request<Listing[]>("lobbies");
    if (n === seq.current) setRows(rows);
  }, []);
  const accept = useCallback((r: Room) => {
    setRoom((old) =>
      old?.code === r.code && old.revision > r.revision ? old : r,
    );
  }, []);
  const reset = useCallback(() => {
    setRegister(false);
    setUser(null);
    setRoom(null);
    open(null);
    online(false);
  }, []);
  const fail = useCallback(
    (e: unknown) => {
      if (e instanceof Failure && e.status === 401) reset();
      tell(
        e instanceof Failure
          ? e.message
          : "Не удалось связаться с сервером. Повторите попытку.",
      );
    },
    [reset],
  );
  async function run(work: () => Promise<unknown>) {
    if (busy) return;
    lock(true);
    tell("");
    try {
      await work();
    } catch (e) {
      fail(e);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    let alive = true;
    request<User>("auth/me")
      .then((u) => {
        if (alive) setUser(u);
      })
      .catch((e) => {
        if (!alive) return;
        setUser(null);
        if (e.status !== 401) fail(e);
      });
    return () => {
      alive = false;
    };
  }, [fail]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => tell(""), 5500);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!uid) return;
    let active = true,
      revision = 0;
    const socket: Socket<Events, PlayerEvents> = io({
      transports: ["websocket"],
      autoConnect: false,
    });
    connection.current = socket;
    const refresh = async () => {
      const token = ++revision;
      try {
        const current = await request<{ code: string } | null>(
          "lobbies/current",
        );
        const r = current
          ? await request<Room>("lobbies/" + current.code)
          : null;
        if (active && token === revision) {
          if (r) accept(r);
          else setRoom(null);
        }
        if (active && location.pathname === "/") await listing();
      } catch (e) {
        if (active) fail(e);
      }
    };
    let retry: ReturnType<typeof setTimeout>;
    socket.on("connect", () => {
      online(true);
      if (socket.recovered || revision > 0)
        request<User>("auth/me").then(setUser).catch(fail);
      void refresh();
    });
    socket.on("disconnect", () => online(false));
    socket.on("connect_error", (e) => {
      if (e.message === "AUTH") {
        reset();
        tell("Сессия истекла");
      } else if (!socket.active)
        retry = setTimeout(() => socket.connect(), 3000);
    });
    socket.on("lobby:updated", (r) => {
      revision++;
      accept(r);
    });
    socket.on("lobby:removed", (code, reason) => {
      revision++;
      setRoom((old) => (old?.code === code ? null : old));
      open(null);
      tell(reason);
      if (location.pathname.endsWith("/" + code)) go("/", true);
    });
    socket.on("lobbies:updated", () => {
      if (location.pathname === "/") listing().catch(fail);
    });
    socket.on("session:end", reset);
    socket.on("account:updated", () =>
      request<User>("auth/me").then(setUser).catch(fail),
    );
    socket.connect();
    return () => {
      active = false;
      clearTimeout(retry);
      socket.removeAllListeners();
      connection.current = null;
      socket.disconnect();
    };
  }, [uid, accept, listing, fail, reset]);
  useEffect(() => {
    if (uid && !code) listing().catch(fail);
  }, [code, uid, listing, fail]);
  useEffect(() => {
    if (room && room.code === code && path !== route(room)) {
      go(route(room), true);
    }
  }, [code, path, room]);
  function join(c: string, password?: string) {
    void run(async () => {
      try {
        const r = await request<Room>("lobbies/" + c + "/join", "POST", {
          password,
        });
        accept(r);
        open(null);
        go(route(r));
      } catch (e) {
        if (e instanceof Failure && e.code === "PASSWORD") {
          invite(c);
          open("password");
        }
        throw e;
      }
    });
  }
  function send(action: string, body: unknown = {}) {
    if (!room) return;
    void run(async () => {
      const path = ["finish-preview", "move", "return"].includes(action)
        ? "games/"
        : "lobbies/";
      const close = action === "close";
      const r = await request<Room | null>(
        path + room.code + (close ? "" : "/" + action),
        close ? "DELETE" : action === "settings" ? "PATCH" : "POST",
        body,
      );
      open(null);
      if (r) {
        accept(r);
        if (action === "settings") tell("Настройки сохранены");
      } else {
        setRoom(null);
        go("/", true);
      }
    });
  }
  function confirm(label: string, action: string, userId = "") {
    ask({ label, action, userId });
    open("confirm");
  }
  const copy = (value: string) =>
    run(async () => {
      await navigator.clipboard.writeText(value);
      tell("Скопировано");
    });
  const preview = (value: string) =>
    request<string>("auth/avatar", "POST", value);
  const profile = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const nickname = String(fields.get("nickname"));
        const password = String(fields.get("password") ?? "");
        if (!user && Array.from(password).length < 5) {
          tell("Пароль должен содержать минимум 5 символов.");
          return;
        }
        void run(async () => {
          const u = await request<User>(
            user ? "auth/me" : register ? "auth/register" : "auth/login",
            user ? "PATCH" : "POST",
            user
              ? {
                  nickname,
                  avatar: link.trim() ? await preview(link.trim()) : avatar,
                }
              : { nickname, password },
          );
          setUser(u);
          open(null);
        });
      }}
    >
      {user && (
        <div className="avatar-editor">
          <div className="avatar-actions">
            <Avatar user={user} preview={avatar} />
            <div>
              <input
                ref={fileInput}
                hidden
                aria-label="Файл аватара"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  if (file.size > 5 * 1024 * 1024)
                    return tell("Выберите картинку до 5 МБ.");
                  void run(async () => {
                    const data = await new Promise<string>(
                      (resolve, reject) => {
                        const reader = new FileReader();
                        reader.onload = () => resolve(String(reader.result));
                        reader.onerror = reject;
                        reader.readAsDataURL(file);
                      },
                    );
                    setAvatar(await preview(data));
                    setLink("");
                  });
                }}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                Загрузить фото
              </button>
              {(avatar === undefined ? user.avatarId : avatar) && (
                <button
                  className="plain"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setAvatar(null);
                    setLink("");
                  }}
                >
                  Удалить аватар
                </button>
              )}
            </div>
          </div>
          <small>JPG, PNG, GIF или WebP до 5 МБ</small>
          <label htmlFor="avatar-link">Или ссылка на картинку</label>
          <div className="row">
            <input
              id="avatar-link"
              type="url"
              placeholder="https://…"
              value={link}
              disabled={busy}
              onChange={(e) => setLink(e.target.value)}
            />
            <button
              type="button"
              disabled={busy || !link.trim()}
              onClick={() =>
                void run(async () => {
                  setAvatar(await preview(link.trim()));
                  setLink("");
                })
              }
            >
              Показать
            </button>
          </div>
          {busy && <small role="status">Обработка…</small>}
        </div>
      )}
      <label>
        Ваш никнейм
        <input
          name="nickname"
          autoComplete={user ? "nickname" : "username"}
          autoCapitalize="none"
          placeholder="От 2 до 20 символов"
          required
          minLength={2}
          maxLength={20}
          defaultValue={user?.nickname}
        />
      </label>
      {!user && (
        <label>
          Пароль
          <input
            type="password"
            autoComplete={register ? "new-password" : "current-password"}
            name="password"
            required
            minLength={5}
            placeholder={
              register ? "Любые 5 символов или больше" : "Введите пароль"
            }
          />
        </label>
      )}
      <button className="primary" disabled={busy}>
        {user ? "Сохранить" : register ? "Создать аккаунт" : "Войти"}
      </button>
    </form>
  );
  const r = room?.code === code ? room : null;
  const host = r?.hostId === uid;
  const playing = r?.status === "PLAYING";
  const ready = r?.players.find((p) => p.id === uid)?.isReady;
  return (
    <fieldset disabled={busy}>
      <header>
        <div className="row">
          <button className="brand" onClick={() => go("/")}>
            <Club fill="currentColor" />
            Козёл
          </button>
          {user && (
            <button
              className="profile-link"
              onClick={() => {
                setAvatar(undefined);
                setLink("");
                showShop(false);
                open("profile");
              }}
            >
              <span className="profile-picture">
                <Avatar user={user} />
                <i className={connected ? "dot" : "dot off"} />
              </span>
              <span className="profile-name">{user.nickname}</span>
              <span className="diamonds" title="Алмазы">
                <Gem size={16} aria-label="Алмазы" />
                {user.diamonds}
              </span>
            </button>
          )}
          <Guide room={r} />
        </div>
      </header>
      <main>
        {user === undefined ? (
          <div className="empty">Загрузка…</div>
        ) : !user ? (
          <section className="welcome account">
            <Cards />
            <small>КАРТОЧНЫЙ КЛУБ</small>
            <h1>{code ? "Приглашение " + code : "Козёл"}</h1>
            <div className="auth-modes">
              <button
                type="button"
                aria-pressed={!register}
                onClick={() => {
                  setRegister(false);
                  tell("");
                }}
              >
                Вход
              </button>
              <button
                type="button"
                aria-pressed={register}
                onClick={() => {
                  setRegister(true);
                  tell("");
                }}
              >
                Регистрация
              </button>
            </div>
            {profile}
            {register && <small>Никнейм уникален без учёта регистра</small>}
          </section>
        ) : (
          <>
            {!connected && <p role="status">Подключаемся к серверу…</p>}
            {!code ? (
              <Home
                current={room}
                rows={rows}
                open={() => open("create")}
                go={() => room && go(route(room))}
                join={join}
                refresh={() => void run(listing)}
              />
            ) : !r ? (
              <section className="welcome">
                <h2>
                  {section === "game"
                    ? "Доступ только для участников"
                    : "Приглашение в лобби"}
                </h2>
                <h1>{code}</h1>
                {section !== "game" && (
                  <button
                    className="primary"
                    disabled={!connected}
                    onClick={() => join(code)}
                  >
                    Присоединиться
                  </button>
                )}
                <button onClick={() => go("/")}>На главную</button>
              </section>
            ) : (
              <>
                <div className="row">
                  <button onClick={() => go("/")}>
                    <ArrowLeft size={16} />К списку
                  </button>
                  {!playing && host && (
                    <button onClick={() => open("settings")}>
                      <Settings2 size={16} />
                      Настройки игры
                    </button>
                  )}
                </div>
                <div className="roomTitle">
                  <h1>{r.name}</h1>
                  <small>
                    {modes[r.gameMode].name} ·{" "}
                    {rulesets.find((rule) => rule.id === r.rulesetId)?.name} ·{" "}
                    {r.players.length}/{modes[r.gameMode].playerCount} ·{" "}
                    {privacy[r.visibility]} · Переподключение{" "}
                    {r.settings.reconnectTimeout} с
                    {!playing && " · Закрытие через час без действий игроков"}
                    {r.rulesetId === "kozel" &&
                      (r.settings.turnTimeLimit
                        ? " · Ход " + r.settings.turnTimeLimit + " с"
                        : " · Без таймера")}
                  </small>
                </div>
                {!playing && (
                  <div className="actions">
                    <button
                      aria-label="Скопировать код"
                      onClick={() => copy(code)}
                    >
                      {code}
                      <Copy size={15} />
                    </button>
                    <button
                      onClick={() => copy(location.origin + "/lobby/" + code)}
                    >
                      <Link2 size={16} />
                      Ссылка
                    </button>
                  </div>
                )}
                {playing && r.rulesetId === "kozel" ? (
                  <Match
                    key={r.gameId}
                    connection={connection}
                    room={r}
                    connected={connected}
                    send={send}
                    host={host}
                    exit={() =>
                      confirm("Прервать партию и вернуться в лобби", "return")
                    }
                  />
                ) : (
                  <>
                    {r.rulesetId === "kozel" && (
                      <Summary
                        r={rules.parse(r.settings.rules)}
                        mode={r.gameMode}
                      />
                    )}
                    <Table
                      room={r}
                      id={user.id}
                      sit={(seat) => send("seat", { seat })}
                      manage={(p) => {
                        pick(p);
                        open("player");
                      }}
                    />
                    {!playing &&
                      host &&
                      r.rulesetId === "kozel" &&
                      r.players.length < modes[r.gameMode].playerCount && (
                        <form
                          className="botbar"
                          onSubmit={(e) => {
                            e.preventDefault();
                            send("bot", {
                              seat: Number(
                                new FormData(e.currentTarget).get("seat"),
                              ),
                            });
                          }}
                        >
                          <select name="seat" aria-label="Место бота">
                            {Array.from(
                              { length: modes[r.gameMode].playerCount },
                              (_, i) => i,
                            )
                              .filter(
                                (i) => !r.players.some((p) => p.seat === i),
                              )
                              .map((i) => (
                                <option key={i} value={i}>
                                  Место {i + 1}
                                  {r.gameMode === "TEAM_2V2"
                                    ? " · К" + ((i % 2) + 1)
                                    : ""}
                                </option>
                              ))}
                          </select>
                          <button>
                            <Bot size={18} />
                            Добавить бота
                          </button>
                        </form>
                      )}
                    {r.rulesetId === "preview" && (
                      <small className="hint">
                        Проверка соединения без карт
                      </small>
                    )}
                    {playing ? (
                      host && (
                        <div className="actions">
                          <button
                            className="primary"
                            onClick={() =>
                              send("finish-preview", { gameId: r.gameId })
                            }
                          >
                            Завершить тестовую партию
                          </button>
                        </div>
                      )
                    ) : (
                      <>
                        <div className="actions">
                          <button
                            disabled={!connected}
                            className={ready ? "" : "primary"}
                            onClick={() => send("ready", { isReady: !ready })}
                          >
                            {ready ? "Не готов" : "Я готов"}
                          </button>
                          {host && (
                            <button
                              className="primary"
                              disabled={
                                !connected ||
                                r.players.length !==
                                  modes[r.gameMode].playerCount ||
                                !r.players.every((p) => p.online && p.isReady)
                              }
                              onClick={() => send("start")}
                            >
                              Начать игру
                            </button>
                          )}
                        </div>
                        <div className="actions">
                          <button
                            className="plain"
                            onClick={() => confirm("Выйти из лобби", "leave")}
                          >
                            Выйти из лобби
                          </button>
                          {host && (
                            <button
                              className="plain danger"
                              onClick={() =>
                                confirm("Закрыть комнату", "close")
                              }
                            >
                              Закрыть комнату
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </>
                )}
              </>
            )}
          </>
        )}
      </main>
      {modal && (
        <div
          className="shade"
          onKeyDown={(e) => {
            if (e.key === "Escape") open(null);
          }}
        >
          <section className="modal" role="dialog" aria-modal="true">
            <button
              className="x"
              aria-label="Отмена"
              onClick={() => open(null)}
            >
              <X size={18} />
            </button>
            {modal === "profile" && user && (
              <>
                <h2>Профиль</h2>
                <span className="diamonds">
                  <Gem size={18} />
                  Алмазы · {user?.diamonds}
                </span>
                <div className="auth-modes profile-tabs">
                  <button aria-pressed={!shop} onClick={() => showShop(false)}>
                    Аккаунт
                  </button>
                  <button aria-pressed={shop} onClick={() => showShop(true)}>
                    Карточки
                  </button>
                </div>
                {shop && (
                  <CardShop
                    user={user}
                    playing={room?.status === "PLAYING"}
                    choose={(skin, buy) =>
                      void run(async () => {
                        const account = await request<User>(
                          "auth/card",
                          "POST",
                          { skin, buy },
                        );
                        setUser(account);
                        tell(
                          room?.status === "PLAYING"
                            ? "Выбрано для следующей партии"
                            : "Оформление выбрано",
                        );
                      })
                    }
                  />
                )}
                <div className="account-fields" hidden={shop}>
                  {profile}
                  <button
                    disabled={!!room}
                    onClick={() =>
                      run(async () => {
                        await request("auth/logout", "POST");
                        reset();
                        go("/");
                      })
                    }
                  >
                    <LogOut size={16} />
                    Выйти из аккаунта
                  </button>
                  {room && <small>Сначала выйдите из лобби.</small>}
                </div>
              </>
            )}
            {(modal === "create" || modal === "settings") && (
              <Settings
                room={modal === "settings" ? (r ?? undefined) : undefined}
                save={(data) =>
                  modal === "settings"
                    ? send("settings", data)
                    : run(async () => {
                        const result = await request<Room>(
                          "lobbies",
                          "POST",
                          data,
                        );
                        accept(result);
                        open(null);
                        go(route(result));
                      })
                }
              />
            )}
            {modal === "password" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  join(
                    pending,
                    String(new FormData(e.currentTarget).get("password")),
                  );
                }}
              >
                <h2>Вход в {pending}</h2>
                <label>
                  Пароль
                  <input
                    required
                    type="password"
                    name="password"
                    maxLength={128}
                  />
                </label>
                <button className="primary">Войти</button>
              </form>
            )}
            {modal === "player" && target && (
              <>
                <h2>{target.nickname}</h2>
                {!target.isBot && (
                  <button
                    onClick={() =>
                      confirm(
                        "Передать права владельца",
                        "transfer-host",
                        target.id,
                      )
                    }
                  >
                    Передать права владельца
                  </button>
                )}
                <button
                  className="danger"
                  onClick={() => confirm("Исключить игрока", "kick", target.id)}
                >
                  Исключить игрока
                </button>
              </>
            )}
            {modal === "confirm" && (
              <>
                <h2>
                  {question.label}
                  {question.userId ? " · " + target?.nickname : ""}?
                </h2>
                <button
                  className="primary"
                  onClick={() =>
                    send(
                      question.action,
                      question.action === "return"
                        ? { gameId: room?.gameId }
                        : question.userId
                          ? { userId: question.userId }
                          : {},
                    )
                  }
                >
                  Подтвердить
                </button>
                <button onClick={() => open(null)}>Отмена</button>
              </>
            )}
          </section>
        </div>
      )}
      {notice && <div role="alert">{notice}</div>}
      {busy && <div className="loading" />}
    </fieldset>
  );
}

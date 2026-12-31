import { useEffect, useState, useRef, type RefObject } from "react";
import type { View, Move } from "../game/kozel";
import Avatar from "./Avatar";
import {
  Card,
  comparable,
  rank,
  rules,
  suit,
  suits,
  trumps,
} from "../game/rules";
import { winReward, type Room } from "../shared";
import { Gem } from "lucide-react";
import { ReactionPicker, useReactions, type Connection } from "./Reactions";
import { Summary } from "./Variants";
import CardMotion from "./CardMotion";
import { canPlace, sameSuit, wild, type Defense } from "../game/shaha";
import type { Rules } from "../game/rules";

function Face({ c }: { c: Card }) {
  const index =
    ({ Т: "A", "10": "T", К: "K", Д: "Q", В: "J" } as Record<string, string>)[
      rank(c)
    ] ?? rank(c);
  const symbol = { "♣": "C", "♦": "D", "♥": "H", "♠": "S" }[suit(c)];
  return (
    <span
      className="face illustrated"
      data-ten={rank(c) === "10" ? "" : undefined}
      role="img"
      aria-label={c}
      data-red={"♥♦".includes(suit(c))}
      style={{ backgroundImage: "url(/cards/" + index + symbol + ".svg)" }}
    >
      <b>{rank(c)}</b>
      <b>{rank(c)}</b>
    </span>
  );
}
function Clock({ until, limit }: { until: number; limit: number }) {
  const remaining = () => Math.max(0, until - Date.now());
  const [ms, set] = useState(remaining);
  useEffect(() => {
    const timer = setInterval(() => set(Math.max(0, until - Date.now())), 150);
    return () => clearInterval(timer);
  }, [until]);
  return (
    <div className={"turnclock" + (ms <= 5000 ? " urgent" : "")} role="timer">
      <progress value={ms} max={limit * 1000} />
      <b>{Math.ceil(ms / 1000)} с</b>
    </div>
  );
}
type Drag = {
  card: Card;
  pointer: number;
  x: number;
  y: number;
  inside: boolean;
};
function Hand({
  cards,
  allowed,
  table,
  play,
  trump,
  selected,
  toggle,
  defend,
  dragging,
}: {
  cards: Card[];
  allowed: Card[];
  table: RefObject<HTMLDivElement | null>;
  play: (c: Card) => void;
  trump: (c: Card) => boolean;
  selected?: Card[];
  toggle?: (card: Card) => void;
  defend?: (c: Card, target?: Card) => void;
  dragging?: (card?: Card) => void;
}) {
  const [drag, set] = useState<Drag | null>(null);
  const origin = useRef({ x: 0, y: 0 });
  function hit(x: number, y: number) {
    const rect = table.current?.getBoundingClientRect();
    return (
      !!rect &&
      x >= rect.left &&
      x <= rect.right &&
      y >= rect.top &&
      y <= rect.bottom
    );
  }
  return (
    <div className="hand" data-drop={drag?.inside}>
      {cards.map((c) => (
        <button
          type="button"
          className={"playingcard" + (drag?.card === c ? " lifted" : "")}
          key={c}
          data-card={c}
          aria-pressed={selected?.includes(c)}
          aria-label={"Сыграть " + c}
          disabled={!allowed.includes(c)}
          data-trump={trump(c)}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || drag) return;
            origin.current = { x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
            dragging?.(c);
            set({
              pointer: e.pointerId,
              x: e.clientX,
              y: e.clientY,
              card: c,
              inside: false,
            });
          }}
          onPointerMove={(e) => {
            if (drag?.pointer === e.pointerId)
              set({
                ...drag,
                x: e.clientX,
                y: e.clientY,
                inside: hit(e.clientX, e.clientY),
              });
          }}
          onPointerUp={(e) => {
            if (drag?.pointer !== e.pointerId) return;
            set(null);
            dragging?.();
            if (!allowed.includes(c)) return;
            if (hit(e.clientX, e.clientY)) {
              if (defend) {
                const target = document
                  .elementFromPoint(e.clientX, e.clientY)
                  ?.closest(".face")
                  ?.closest<HTMLElement>("[data-target]")?.dataset.target as
                  Card | undefined;
                defend(c, target);
              } else play(c);
            } else if (
              Math.hypot(
                e.clientX - origin.current.x,
                e.clientY - origin.current.y,
              ) < 10
            )
              toggle?.(c);
          }}
          onPointerCancel={() => {
            set(null);
            dragging?.();
          }}
          onLostPointerCapture={() => {
            set(null);
            dragging?.();
          }}
          onClick={(e) => {
            if (e.detail === 0) (toggle ?? play)(c);
          }}
        >
          <Face c={c} />
        </button>
      ))}
      {drag && (
        <div
          aria-hidden
          className="dragghost"
          style={{ left: drag.x, top: drag.y }}
        >
          <Face c={drag.card} />
        </div>
      )}
    </div>
  );
}
function BundleHand({
  g,
  r,
  cards,
  table,
  busy,
  move,
  placed,
  dragging,
}: {
  g: View;
  r: Rules;
  cards: Card[];
  table: RefObject<HTMLDivElement | null>;
  busy: boolean;
  move: (m: Move) => void;
  placed: Defense;
  dragging: (card?: Card) => void;
}) {
  const [selected, set] = useState<Card[]>([]);
  const lead = g.trick.map((p) => p.card);
  const mine = g.turn === g.seat;
  const [notice, notify] = useState("");
  const used = Object.values(placed);
  const defending = lead.length > 0 && !g.building;
  const blind = defending && !!r.shaha?.blindDiscard;
  const [open, setOpen] = useState(false);
  const discarding = defending && !blind && (open || g.discarding);
  const limit = lead.length;
  const allowed =
    busy || !mine
      ? []
      : cards.filter((c) => defending || sameSuit([...lead, c]));
  const defend = (card: Card, target?: Card) => {
    if (busy || !mine) return;
    if (
      !target ||
      !canPlace(lead, placed, target, card, cards, g.trump, r.shaha!)
    ) {
      notify(
        target
          ? "Этой картой не побить. Попробуйте другую."
          : "Перетащите карту прямо на карту соперника",
      );
      return;
    }
    notify("");
    set([]);
    move({ type: "cover", target, card });
  };
  return (
    <>
      <Hand
        cards={cards.filter((c) => !used.includes(c))}
        allowed={allowed}
        table={table}
        selected={selected}
        defend={defending && !discarding ? defend : undefined}
        dragging={defending && !discarding ? dragging : undefined}
        toggle={
          blind
            ? (c) => {
                notify("");
                if (used.length) {
                  notify("Сначала отмените защиту, чтобы выбрать сброс");
                  return;
                }
                if (selected.length === limit && !selected.includes(c)) return;
                set(
                  selected.includes(c)
                    ? selected.filter((x) => x !== c)
                    : [...selected, c],
                );
              }
            : undefined
        }
        play={(c) => {
          if (!busy && mine && (!defending || discarding))
            move(
              discarding
                ? { type: "discardOpen", card: c }
                : { type: "play", card: c },
            );
        }}
        trump={(c) => comparable(r, c, g.trump).group === "trump"}
      />
      {!busy && mine && (
        <div className="bundle-controls">
          {!defending ? (
            <>
              <small role="status">
                {g.intercepted
                  ? "Перехват · выложите все четыре козыря"
                  : lead.length
                    ? allowed.length
                      ? "Добавьте карту той же масти или завершите заход"
                      : "Завершите заход, чтобы передать ход"
                    : "Перетащите первую карту на стол"}
              </small>
              <div className="actions">
                <button
                  disabled={!lead.length}
                  onClick={() => move({ type: "undoLead" })}
                >
                  Вернуть последнюю
                </button>
                <button
                  className="primary"
                  disabled={
                    !lead.length || (g.intercepted && lead.length !== 4)
                  }
                  onClick={() => move({ type: "finishLead" })}
                >
                  Завершить заход
                </button>
              </div>
            </>
          ) : (
            <>
              <small role="status">
                {notice ||
                  (discarding
                    ? "Сбросьте на стол по одной · " +
                      used.length +
                      " из " +
                      limit
                    : selected.length
                      ? "Для сброса выбрано " + selected.length + " из " + limit
                      : lead.includes(wild)
                        ? "Шаху не побить. Сбросьте карт · " + limit
                        : used.includes(wild) && r.shaha?.sweep
                          ? "Шаха берёт взятку. Доложите любые карты по одной"
                          : "Побито " +
                            used.length +
                            " из " +
                            limit +
                            " · Перетащите карту на цель")}
              </small>
              <div className="actions">
                {(blind || used.length > 0) && (
                  <button
                    disabled={!selected.length && !used.length}
                    onClick={() => {
                      set([]);
                      if (used.length) move({ type: "undoDefense" });
                      notify("");
                    }}
                  >
                    {used.length
                      ? discarding
                        ? "Отменить сброс"
                        : "Отменить защиту"
                      : "Очистить"}
                  </button>
                )}
                {!blind && !used.length && (
                  <button
                    onClick={() => {
                      notify("");
                      setOpen(!open);
                    }}
                  >
                    {open ? "Отменить сброс" : "Сбросить открыто"}
                  </button>
                )}
                {blind && selected.length === limit && (
                  <button
                    className="primary"
                    onClick={() =>
                      move({
                        type: "bundle",
                        response: "discard",
                        cards: selected,
                      })
                    }
                  >
                    Сбросить · {limit}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {!busy && g.canIntercept && (
        <button className="primary" onClick={() => move({ type: "intercept" })}>
          Перехватить ход · 4 козыря
        </button>
      )}
    </>
  );
}
export default function Match({
  connection,
  room,
  connected,
  send,
  exit,
  host,
}: {
  room: Room;
  connection: Connection;
  connected: boolean;
  send: (action: string, body: unknown) => void;
  exit: () => void;
  host: boolean;
}) {
  const [state, set] = useState<{
    play: View;
    revision: number;
    until: number | null;
    remaining: number;
  }>();
  const table = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{
    step: number;
    drag?: Card;
  }>();
  const [retry, refresh] = useState(0);
  const [error, fail] = useState(false);
  const { code, revision, gameId } = room;
  const reaction = useReactions(connection, gameId);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/games/" + code, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw Error();
        const data = await res.json();
        if (data.gameId !== gameId || !data.play) throw Error();
        if (!controller.signal.aborted) {
          set({
            ...data,
            remaining: Math.max(
              0,
              (data.play.motion?.until ?? 0) - data.serverTime,
            ),
            until: data.deadline
              ? Date.now() + data.deadline - data.serverTime
              : null,
          });
          fail(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => controller.abort();
  }, [code, gameId, revision, retry, connected]);
  useEffect(() => {
    if (!state?.remaining) return;
    const timer = setTimeout(
      () =>
        set((current) =>
          current === state ? { ...state, remaining: 0 } : current,
        ),
      state.remaining,
    );
    return () => clearTimeout(timer);
  }, [state]);
  if (error)
    return (
      <button onClick={() => refresh(retry + 1)}>
        Не удалось загрузить карты. Повторить
      </button>
    );
  if (!state) return <p>Получаем карты…</p>;
  const g = state.play,
    r = rules.parse(room.settings.rules);
  const player = (seat: number) => room.players.find((p) => p.seat === seat)!;
  const label = (index: number) =>
    room.gameMode === "TEAM_2V2"
      ? "Команда " + (index + 1)
      : player(index).nickname + " · " + (index + 1);
  const move = (action: Move) => send("move", { gameId, step: g.step, action });
  const animating = state.remaining > 0;
  const collecting = animating && g.motion?.kind === "collect";
  const plays = collecting && g.last ? g.last.plays : g.trick;
  const busy = animating || !connected || state.revision < revision;
  const mine = g.turn === g.seat;
  const done = g.phase === "round" || g.phase === "over";
  const active =
    !!r.shaha && mine && !busy && !g.building && g.trick.length > 0;
  const draft = active && hover?.step === g.step ? hover : undefined;
  const placed = g.defense ?? {};
  const strong = (c: Card) => comparable(r, c, g.trump);
  const sorted = [...g.hand].sort(
    (a, b) =>
      ["trump", ...suits].indexOf(strong(a).group) -
        ["trump", ...suits].indexOf(strong(b).group) ||
      strong(b).power - strong(a).power,
  );
  const last = g.last;
  const round = g.history.length + (done ? 0 : 1);
  return (
    <section
      className="match"
      data-step={g.step}
      data-motion={animating ? g.motion?.kind : undefined}
    >
      {animating && (
        <CardMotion
          key={g.step}
          game={g}
          remaining={state.remaining}
          clockwise={r.clockwise}
        />
      )}
      <div className="roundline">
        <b>
          {r.shaha ? "Кон" : "Раздача"} {round}{" "}
          {g.double && !done ? (r.shaha ? "· за 4" : "×2") : ""}
        </b>
        <span>
          Козырь · {g.phase === "choose" ? "выбор" : (g.trump ?? "—")}{" "}
          {g.shown && "(" + g.shown + ")"}
        </span>
        <span>Колода · {g.stock}</span>
      </div>
      <div className="scoreboard">
        {g.points.map((value, i) => (
          <div key={i} data-team={room.gameMode === "TEAM_2V2" ? i + 1 : null}>
            <b>{label(i)}</b>
            <strong>
              {g.score[i]} / {r.target}
            </strong>
            <small>
              {value === null ? "Очки скрыты до конца кона" : "Очки " + value} ·
              Взятки {g.tricks[i]}
            </small>
          </div>
        ))}
      </div>
      {done && !animating ? (
        <div className="results">
          <h2>
            {g.phase === "over"
              ? "Победа · " + g.winners.map(label).join(", ")
              : g.history.at(-1)?.draw
                ? "Ничья"
                : "Раздача завершена"}
          </h2>
          {g.phase === "over" &&
            g.winners.length < g.score.length &&
            g.winners.includes((player(g.seat).team ?? g.seat + 1) - 1) && (
              <span className="diamonds">
                <Gem size={20} />+{winReward} алмазов за победу
              </span>
            )}
          {r.shaha && g.phase === "over" && (
            <b>
              Козёл — {player(g.score.findIndex((v) => v >= r.target)).nickname}
            </b>
          )}
          <p>
            {r.scoring === "penalty" ? "Штрафы" : "Баллы"} ·{" "}
            {g.history
              .at(-1)
              ?.awards.map((a, i) => label(i) + " +" + a)
              .join(" · ")}
          </p>
          {g.phase === "round" && (
            <button
              className="primary"
              disabled={busy}
              onClick={() => move({ type: "next" })}
            >
              Следующая раздача{" "}
              {g.double ? (r.shaha ? "за 4 балла" : "×2") : ""}
            </button>
          )}
          {g.phase === "over" &&
            (host ? (
              <button
                className="primary"
                onClick={() => send("return", { gameId })}
              >
                Вернуть всех в лобби
              </button>
            ) : (
              <p>Владелец вернёт всех в лобби</p>
            ))}
        </div>
      ) : (
        <>
          <div className="arena" ref={table}>
            <div className="table-head">
              <div className="opponents">
                {Array.from({ length: room.players.length - 1 }, (_, i) => {
                  const seat = (g.seat + i + 1) % room.players.length,
                    p = player(seat);
                  return (
                    <div
                      key={p.id}
                      data-place={seat}
                      data-team={p.team}
                      className={
                        seat === g.turn && (!animating || collecting)
                          ? "active"
                          : ""
                      }
                    >
                      {reaction(p.id)}
                      <b>
                        <Avatar user={p} />
                        {p.nickname}
                      </b>
                      <small>
                        {!p.online
                          ? "Нет связи"
                          : (p.team ? "К" + p.team + " · " : "") +
                            "Карт " +
                            g.counts[seat]}
                      </small>
                    </div>
                  );
                })}
              </div>
              {g.trump && (
                <div
                  className="trump-marker"
                  role="img"
                  aria-label={"Козырь — " + trumps[g.trump]}
                  data-red={"♥♦".includes(g.trump)}
                >
                  <strong>{g.trump}</strong>
                  Козырь
                </div>
              )}
            </div>
            <h2 role="status">
              {collecting && last
                ? "Взятка · " +
                  (last.winner === g.seat
                    ? "Вы"
                    : player(last.winner).nickname) +
                  (last.points === null
                    ? " · закрытый сброс"
                    : " +" + last.points)
                : animating
                  ? "Раздача карт"
                  : g.phase === "choose"
                    ? mine
                      ? "Выберите козырь"
                      : "Выбирает " + player(g.turn).nickname
                    : mine
                      ? "Ваш ход"
                      : g.building
                        ? player(g.turn).nickname + " выкладывает карты"
                        : "Ходит " + player(g.turn).nickname}
            </h2>
            {!animating &&
              state.until &&
              room.settings.turnTimeLimit &&
              !player(g.turn).isBot && (
                <Clock
                  key={g.step}
                  until={state.until}
                  limit={room.settings.turnTimeLimit}
                />
              )}
            {!animating && g.phase === "choose" && mine ? (
              <div className="actions">
                {suits.map((trump) => (
                  <button
                    key={trump}
                    className="suitbtn"
                    disabled={busy}
                    onClick={() => move({ type: "choose", trump })}
                  >
                    {trump}
                  </button>
                ))}
              </div>
            ) : (
              <div
                className={
                  "trick" + (r.shaha && plays.length ? " grouped" : "")
                }
                style={
                  r.shaha && plays.length
                    ? {
                        gridTemplateColumns:
                          "repeat(" +
                          (collecting ? plays.length / 2 : plays.length) +
                          ", minmax(0, 1fr))",
                      }
                    : undefined
                }
              >
                {plays.length ? (
                  plays.map((p, i) => (
                    <div
                      key={p.card ?? i}
                      data-target={active ? p.card : undefined}
                      data-covered={!!(p.card && placed[p.card])}
                      data-legal={
                        draft?.drag && p.card
                          ? canPlace(
                              g.trick.map((p) => p.card),
                              placed,
                              p.card,
                              draft.drag,
                              g.hand,
                              g.trump,
                              r.shaha!,
                            )
                          : undefined
                      }
                      className={
                        collecting && last?.winner === p.seat ? "won" : ""
                      }
                    >
                      {p.card && !("faceDown" in p && p.faceDown) ? (
                        <Face c={p.card} />
                      ) : (
                        <span
                          className="face card-back"
                          role="img"
                          aria-label="Закрытая карта"
                        >
                          ♣
                        </span>
                      )}
                      {p.card && placed[p.card] && (
                        <div className="placed">
                          <Face c={placed[p.card]!} />
                        </div>
                      )}
                      <small>
                        {p.seat === g.seat ? "Вы" : player(p.seat).nickname}
                      </small>
                    </div>
                  ))
                ) : animating ? (
                  <i className="deal-pack">♣</i>
                ) : (
                  <small>{last ? "Начало новой взятки" : "Первый заход"}</small>
                )}
              </div>
            )}
          </div>
          <div className="row hand-label">
            {reaction(player(g.seat).id)}
            <b data-place={g.seat}>
              <Avatar user={player(g.seat)} />
              {player(g.seat).nickname}{" "}
              {player(g.seat).team && "· К" + player(g.seat).team}
            </b>
            <small>
              {!animating && mine && g.phase === "play"
                ? r.shaha
                  ? active
                    ? r.shaha.blindDiscard
                      ? "Тяните для защиты · Нажимайте для сброса"
                      : "Перетаскивайте по одной карте"
                    : "Выкладывайте по одной карте"
                  : "Перетащите карту на стол"
                : "Ваша рука"}
            </small>
            <ReactionPicker
              connected={connected}
              send={(id) =>
                connection.current?.volatile.emit("game:react", gameId!, id)
              }
            />
          </div>
          {r.shaha ? (
            <BundleHand
              key={g.step}
              placed={placed}
              dragging={(drag) => setHover({ step: g.step, drag })}
              cards={sorted}
              g={g}
              r={r}
              table={table}
              busy={busy}
              move={move}
            />
          ) : (
            <Hand
              key={g.step}
              cards={sorted}
              allowed={busy ? [] : g.allowed}
              table={table}
              play={(card) => move({ type: "play", card })}
              trump={(c) => strong(c).group === "trump"}
            />
          )}
        </>
      )}
      {g.autoSeat !== null && (
        <small>Время вышло · автоход за {player(g.autoSeat).nickname}</small>
      )}
      {last && !collecting && (
        <div className="last">
          <b>
            Взятка · {player(last.winner).nickname}
            {last.points === null ? " · закрытый сброс" : " +" + last.points}
          </b>
          <div>
            {last.plays.map((p, i) => (
              <span
                key={p.card ?? i}
                title={player(p.seat).nickname}
                aria-label={p.card ? undefined : "Закрытая карта"}
              >
                {p.card ?? "🂠"}
              </span>
            ))}
          </div>
        </div>
      )}
      {g.history.length > 0 && !collecting && (
        <details className="summary">
          <summary>История раздач</summary>
          {g.history.map((h, i) => (
            <div key={i}>
              <b>Раздача {i + 1}</b>
              {h.points.map((v, k) => (
                <small key={k}>
                  {label(k)} · {v} очк. · {h.tricks[k]} вз. · +{h.awards[k]} →{" "}
                  {h.score[k]}
                </small>
              ))}
            </div>
          ))}
        </details>
      )}
      <Summary r={r} mode={room.gameMode} />
      {host && g.phase !== "over" && (
        <button className="plain danger" onClick={exit}>
          Прервать партию
        </button>
      )}
    </section>
  );
}

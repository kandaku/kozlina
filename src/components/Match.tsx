import { useEffect, useState, useRef, type RefObject } from "react";
import type { View, Move } from "../game/kozel";
import { Card, comparable, rank, rules, suit, suits } from "../game/rules";
import type { Room } from "../shared";
import { Summary } from "./Variants";
import CardMotion from "./CardMotion";

function Face({ c }: { c: Card }) {
  return (
    <span className="face" data-red={"♥♦".includes(suit(c))}>
      <b>{rank(c)}</b>
      <span>{suit(c)}</span>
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
}: {
  cards: Card[];
  allowed: Card[];
  table: RefObject<HTMLDivElement | null>;
  play: (c: Card) => void;
  trump: (c: Card) => boolean;
}) {
  const [drag, set] = useState<Drag | null>(null);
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
          aria-label={"Сыграть " + c}
          disabled={!allowed.includes(c)}
          data-trump={trump(c)}
          onContextMenu={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || drag) return;
            e.currentTarget.setPointerCapture(e.pointerId);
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
            if (allowed.includes(c) && hit(e.clientX, e.clientY)) play(c);
          }}
          onPointerCancel={() => set(null)}
          onLostPointerCapture={() => set(null)}
          onClick={(e) => {
            if (e.detail === 0) play(c);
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
export default function Match({
  room,
  connected,
  send,
  exit,
  host,
}: {
  room: Room;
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
  const [retry, refresh] = useState(0);
  const [error, fail] = useState(false);
  const { code, revision, gameId } = room;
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
          Раздача {round} {g.double && !done ? "×2" : ""}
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
              Очки {value} · Взятки {g.tricks[i]}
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
              Следующая раздача {g.double ? "×2" : ""}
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
                    <b>{p.nickname}</b>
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
            <h2 role="status">
              {collecting && last
                ? "Взятка · " +
                  (last.winner === g.seat
                    ? "Вы"
                    : player(last.winner).nickname) +
                  " +" +
                  last.points
                : animating
                  ? "Раздача карт"
                  : g.phase === "choose"
                    ? mine
                      ? "Выберите козырь"
                      : "Выбирает " + player(g.turn).nickname
                    : mine
                      ? "Ваш ход"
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
              <div className="trick">
                {plays.length ? (
                  plays.map((p) => (
                    <div
                      key={p.seat}
                      className={
                        collecting && last?.winner === p.seat ? "won" : ""
                      }
                    >
                      <Face c={p.card} />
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
          <div className="row">
            <b data-place={g.seat}>
              {player(g.seat).nickname}{" "}
              {player(g.seat).team && "· К" + player(g.seat).team}
            </b>
            <small>
              {!animating && mine && g.phase === "play"
                ? "Перетащите карту на стол"
                : "Ваша рука"}
            </small>
          </div>
          <Hand
            key={g.step}
            cards={sorted}
            allowed={busy ? [] : g.allowed}
            table={table}
            play={(card) => move({ type: "play", card })}
            trump={(c) => strong(c).group === "trump"}
          />
        </>
      )}
      {g.autoSeat !== null && (
        <small>Время вышло · автоход за {player(g.autoSeat).nickname}</small>
      )}
      {last && !collecting && (
        <div className="last">
          <b>
            Взятка · {player(last.winner).nickname} +{last.points}
          </b>
          <div>
            {last.plays.map((p) => (
              <span key={p.seat} title={player(p.seat).nickname}>
                {p.card}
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

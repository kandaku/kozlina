import { useState } from "react";
import { ArrowRight, Plus, RefreshCw, Users, Search } from "lucide-react";
import { Current, Listing } from "../shared";
import { formats, modes } from "../game/modes";
import { rulesets } from "../game/core";
export function Cards() {
  return (
    <div className="cards" aria-hidden>
      <i>♠</i>
      <i>♥</i>
      <i>♣</i>
    </div>
  );
}
export default function Home({
  current,
  rows,
  open,
  go,
  join,
  refresh,
}: {
  current: Current;
  rows: Listing[];
  open: () => void;
  go: (code: string) => void;
  join: (code: string) => void;
  refresh: () => void;
}) {
  const [filter, set] = useState("");
  const [free, check] = useState(true);
  const [code, type] = useState("");
  const available = (l: Listing) =>
    l.status === "WAITING" && l.count < modes[l.gameMode].playerCount;
  const result = rows.filter(
    (l) => (!filter || l.gameMode === filter) && (!free || available(l)),
  );
  return (
    <>
      <section className="hero">
        <Cards />
        <div>
          <small>КАРТОЧНЫЙ КЛУБ</small>
          <h1>Игра с друзьями</h1>
          {current ? (
            <button className="primary" onClick={() => go(current.code)}>
              Вернуться в {current.status === "PLAYING" ? "игру" : "лобби"}{" "}
              <ArrowRight />
            </button>
          ) : (
            <button className="primary" onClick={open}>
              <Plus />
              Создать лобби
            </button>
          )}
        </div>
      </section>
      {!current && (
        <form
          className="join"
          onSubmit={(e) => {
            e.preventDefault();
            join(code);
          }}
        >
          <input
            placeholder="Код комнаты"
            aria-label="Код комнаты"
            required
            minLength={6}
            maxLength={6}
            value={code}
            onChange={(e) => type(e.target.value.trim().toUpperCase())}
          />
          <button>
            Присоединиться <ArrowRight size={17} />
          </button>
        </form>
      )}
      <div className="row">
        <h2>Публичные лобби</h2>
        <button aria-label="Обновить список" onClick={refresh}>
          <RefreshCw size={17} />
        </button>
      </div>
      <div className="filters">
        <select
          aria-label="Формат"
          value={filter}
          onChange={(e) => set(e.target.value)}
        >
          <option value="">Все форматы</option>
          {formats.map((m) => (
            <option key={m} value={m}>
              {modes[m].name}
            </option>
          ))}
        </select>
        <label>
          <input
            type="checkbox"
            checked={free}
            onChange={(e) => check(e.target.checked)}
          />
          Есть места
        </label>
      </div>
      {!result.length && (
        <div className="empty">
          <Search />
          <b>Нет подходящих комнат</b>
          <small>Обновите список или соберите свой стол.</small>
        </div>
      )}
      {result.map((l) => (
        <div className="listing" key={l.code}>
          <strong>{modes[l.gameMode].name}</strong>
          <div>
            <b>{l.name}</b>
            <small>
              {l.host} · {rulesets.find((r) => r.id === l.rulesetId)?.name}
            </small>
          </div>
          <span>
            <Users size={15} /> {l.count}/{modes[l.gameMode].playerCount}
            <small>
              {l.status === "PLAYING"
                ? "Играют"
                : available(l)
                  ? "Ожидание"
                  : "Заполнено"}
            </small>
          </span>
          <button
            disabled={!!current || !available(l)}
            onClick={() => join(l.code)}
          >
            Войти
          </button>
        </div>
      ))}
    </>
  );
}

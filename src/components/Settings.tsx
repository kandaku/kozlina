import { useState } from "react";
import { formats, modes, GameMode, team } from "../game/modes";
import { rulesets } from "../game/core";
import { defaultTurnSeconds } from "../game/timing";
import { Room, privacy, Options } from "../shared";
import { rules, presets, shaha } from "../game/rules";
import Variants from "./Variants";
export function position(index: number, count: number) {
  const angle = (index * 2 * Math.PI) / count;
  return {
    left: 50 + Math.sin(angle) * 37 + "%",
    top: 50 + Math.cos(angle) * 38 + "%",
  };
}
export default function Settings({
  room,
  save,
}: {
  room?: Room;
  save: (data: Options) => void;
}) {
  const [gameMode, choose] = useState<GameMode>(room?.gameMode ?? "DUEL");
  const [kind, pick] = useState(room?.rulesetId ?? "kozel");
  const [turn, setTurn] = useState(
    room?.rulesetId === "kozel"
      ? (room.settings.turnTimeLimit ?? 0)
      : defaultTurnSeconds,
  );
  const times = [
    ...new Set([0, 5, 10, 15, 30, 45, 60, 90, 120, 180, turn]),
  ].sort((a, b) => a - b);
  const [variant, setVariant] = useState(() =>
    room?.rulesetId === "kozel"
      ? rules.parse(room.settings.rules)
      : room && room.gameMode !== "DUEL"
        ? presets[0]
        : shaha,
  );
  const [visibility, show] = useState<Options["visibility"]>(
    room?.visibility ?? "PUBLIC",
  );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const rule = rulesets.find((v) => v.id === kind)!;
        save({
          name: String(f.get("name")),
          visibility,
          gameMode,
          rulesetId: rule.id,
          rulesetVersion: rule.version,
          password:
            visibility === "PRIVATE" ? String(f.get("password")) : undefined,
          settings: {
            turnTimeLimit: kind === "kozel" ? turn || null : null,
            reconnectTimeout: Number(f.get("timeout")),
            rules: kind === "kozel" ? variant : {},
          },
        });
      }}
    >
      <h2>{room ? "Настройки игры" : "Создать лобби"}</h2>
      <label>
        Название комнаты
        <input
          name="name"
          required
          minLength={2}
          maxLength={48}
          defaultValue={room?.name ?? "Стол друзей"}
        />
      </label>
      <div>Формат игры</div>
      <div className="grid">
        {formats.map((m) => {
          const n = modes[m].playerCount;
          return (
            <button
              type="button"
              className="mode"
              aria-pressed={gameMode === m}
              key={m}
              onClick={() => {
                if (m !== "DUEL" && variant.shaha) setVariant(presets[0]);
                if (
                  m === "DUEL" &&
                  gameMode !== "DUEL" &&
                  variant === presets[0]
                )
                  setVariant(shaha);
                choose(m);
              }}
            >
              <span>
                <strong>{modes[m].name}</strong>
                <small>{n} игрока</small>
              </span>
              <span className="diagram">
                {Array.from({ length: n }, (_, i) => (
                  <i key={i} style={position(i, n)} data-team={team(m, i)} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <label>
        Разновидность
        <select name="rule" value={kind} onChange={(e) => pick(e.target.value)}>
          {rulesets.map((r) => (
            <option
              key={r.id}
              value={r.id}
              disabled={!r.formats.includes(gameMode)}
            >
              {r.name}
            </option>
          ))}
        </select>
      </label>
      <div className="grid">
        <label>
          Доступ
          <select
            value={visibility}
            onChange={(e) => show(e.target.value as Options["visibility"])}
          >
            {Object.entries(privacy).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label>
          Переподключение, с
          <input
            type="number"
            min={30}
            max={600}
            required
            name="timeout"
            defaultValue={room?.settings.reconnectTimeout ?? 120}
          />
        </label>
      </div>
      {visibility === "PRIVATE" && (
        <label>
          Пароль
          <input
            type="password"
            autoComplete="new-password"
            name="password"
            maxLength={128}
            required={room?.visibility !== "PRIVATE"}
            placeholder={
              room?.visibility === "PRIVATE"
                ? "Оставьте пустым, чтобы сохранить"
                : ""
            }
          />
        </label>
      )}
      {kind === "kozel" && (
        <label>
          Таймер хода
          <select
            name="turn"
            value={turn}
            onChange={(e) => setTurn(Number(e.target.value))}
          >
            {times.map((n) => (
              <option key={n} value={n}>
                {n ? n + " с" : "Без таймера"}
              </option>
            ))}
          </select>
          <small>
            По истечении времени сервер сам выберет карту или козырь.
          </small>
        </label>
      )}
      {kind === "kozel" && (
        <Variants r={variant} set={setVariant} mode={gameMode} />
      )}
      <button
        disabled={kind === "kozel" && !rules.safeParse(variant).success}
        className="primary"
      >
        {room ? "Сохранить" : "Создать лобби"}
      </button>
    </form>
  );
}

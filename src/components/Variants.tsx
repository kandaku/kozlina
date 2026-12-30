import { useEffect, useState } from "react";
import {
  Rules,
  card,
  deck,
  presets,
  trumps,
  leads,
  scores,
  rules,
} from "../game/rules";
import { GameMode } from "../game/modes";

export function Summary({ r, mode }: { r: Rules; mode: GameMode }) {
  return (
    <details className="summary">
      <summary>
        Правила · {r.name} · до {r.target}
      </summary>
      <p>
        {r.size} карт ·{" "}
        {r.hand
          ? "по " + r.hand + " с добором от взявшего"
          : "вся колода поровну"}{" "}
        · {trumps[r.trump]}
      </p>
      {r.size === 32 && mode === "FREE_FOR_ALL_3" && (
        <p>
          Для равной раздачи убираются две самые дешёвые карты. При равной цене
          сначала обычные младшие.
        </p>
      )}
      <p>
        Постоянные козыри от старших к младшим —{" "}
        {r.permanent.join(" ") || "нет"}. Они выше козырной масти и не относятся
        к исходным мастям.
      </p>
      <p>
        Старшинство и цена —{" "}
        {r.order
          .slice(0, r.size / 4)
          .map((v) => v + " (" + r.values[v] + ")")
          .join(" · ")}
        . Последняя взятка +{r.last}.
      </p>
      <p>
        Первый ход — {leads[r.first].toLowerCase()}. Далее{" "}
        {r.clockwise ? "по часовой стрелке" : "против часовой стрелки"}. Взявший
        ходит следующим.
      </p>
      <p>
        {r.follow
          ? "Обязательно отвечать в масть."
          : "Можно сбрасывать любую масть."}{" "}
        {r.force && "Без масти нужно козырять."}{" "}
        {r.beat && "Если можно, нужно перебить."}{" "}
        {r.noTrumpLead && "Заход с козыря только при отсутствии обычных карт."}{" "}
        {r.protectPartner &&
          mode === "TEAM_2V2" &&
          "Если берёт союзник, можно не козырять и не перебивать."}
      </p>
      <p>
        {scores[r.scoring]} до {r.target}.{" "}
        {r.scoring === "raw" ? (
          "Побеждает набравший больше очков."
        ) : (
          <>
            Раздачу выигрывает {mode === "TEAM_2V2" ? "пара" : "игрок"} с
            наибольшей суммой. Обычная запись — {r.base}, до {r.threshold}{" "}
            включительно — {r.low}, без взяток — {r.zero}.{" "}
            {r.scoring === "wins"
              ? "Бонус зависит от лучшего соперника."
              : "Каждый проигравший получает свой штраф. Выигрывает сторона с наименьшим штрафом."}{" "}
            При равенстве лидеров баллы не пишутся
            {r.doubleDraw ? ", следующая раздача вдвойне" : ""}.
          </>
        )}
      </p>
    </details>
  );
}
type Props = { r: Rules; set: (r: Rules) => void; mode: GameMode };
export default function Variants({ r, set, mode }: Props) {
  const [saved, library] = useState<Rules[]>([]);
  const [busy, lock] = useState(false);
  const [message, tell] = useState("");
  const [confirm, ask] = useState("");
  const exists = saved.some((v) => v.name === r.name.trim());
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/presets", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then(library)
      .catch(() => {
        if (!controller.signal.aborted) tell("Не удалось загрузить варианты");
      });
    return () => controller.abort();
  }, []);
  async function store(remove: boolean) {
    if (!rules.safeParse(r).success && !remove) {
      tell("Проверьте название, цены и границы баллов");
      return;
    }
    const op = remove ? "Удалить" : "Перезаписать";
    if ((exists || remove) && confirm !== op) {
      ask(op);
      return;
    }
    lock(true);
    try {
      const res = await fetch("/api/presets", {
        method: remove ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json", "X-Kozel": "1" },
        body: JSON.stringify(remove ? { name: r.name } : r),
      });
      if (!res.ok) throw Error();
      library(await res.json());
      tell(
        remove
          ? "Из библиотеки удалено. Настройки на столе сохранены."
          : "Вариант сохранён в вашем профиле",
      );
    } catch {
      tell("Не удалось сохранить изменения");
    } finally {
      lock(false);
      ask("");
    }
  }
  function update(data: Partial<Rules>) {
    set({ ...r, ...data });
    ask("");
    tell("");
  }
  function download() {
    const data = rules.safeParse(r);
    if (!data.success) return tell("Сначала проверьте параметры варианта");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(data.data, null, 2)], {
        type: "application/json",
      }),
    );
    link.download = "kozel-rules.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  async function upload(file: File) {
    try {
      if (file.size > 8192) throw Error();
      const data = rules.parse(JSON.parse(await file.text()));
      update(data);
      tell("Вариант открыт. Сохраните его для повторного использования.");
    } catch {
      tell(
        "Не удалось открыть правила. Нужен JSON этого конструктора до 8 КБ.",
      );
    }
  }
  function select<K extends keyof Rules>(
    label: string,
    key: K,
    choices: Record<string, string>,
  ) {
    return (
      <label>
        {label}
        <select
          value={String(r[key])}
          onChange={(e) => update({ [key]: e.target.value })}
        >
          {Object.entries(choices).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      </label>
    );
  }
  function check(key: keyof Rules, label: string) {
    return (
      <label className="toggle">
        <input
          type="checkbox"
          checked={!!r[key]}
          onChange={(e) =>
            update({
              [key]: e.target.checked,
              ...(key === "follow" && !e.target.checked
                ? { force: false }
                : {}),
            })
          }
        />
        {label}
      </label>
    );
  }
  function num(key: keyof Rules, label: string, min = 0, max = 100) {
    return (
      <label>
        {label}
        <input
          type="number"
          required
          min={min}
          max={max}
          value={String(r[key])}
          onChange={(e) => update({ [key]: Number(e.target.value) })}
          onFocus={(e) => e.currentTarget.select()}
        />
      </label>
    );
  }
  const list = [...presets, ...saved];
  const cards = deck(r.size);
  return (
    <fieldset className="variants" disabled={busy}>
      <label>
        Взять за основу
        <select value="" onChange={(e) => update(list[Number(e.target.value)])}>
          <option value="" disabled>
            Выбрать готовый вариант
          </option>
          <optgroup label="Готовые">
            {presets.map((v, i) => (
              <option key={v.name} value={i}>
                {v.name}
              </option>
            ))}
          </optgroup>
          {saved.length > 0 && (
            <optgroup label="Мои варианты">
              {saved.map((v, i) => (
                <option key={v.name} value={i + presets.length}>
                  {v.name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      <label>
        Название варианта
        <input
          required
          maxLength={36}
          value={r.name}
          onChange={(e) => update({ name: e.target.value })}
        />
      </label>
      <small>
        Меняйте любые параметры. В комнате применится текущая настройка. Для
        других комнат сохраните её в профиле.
      </small>
      <details>
        <summary>Колода и раздача · {r.size} карт</summary>
        <div className="grid">
          <label>
            Колода
            <select
              value={r.size}
              onChange={(e) => {
                const size = Number(e.target.value) as Rules["size"];
                const valid = (rank: Rules["order"][number]) =>
                  deck(size).includes(`${rank}♣`);
                update({
                  size,
                  order: [
                    ...r.order.filter(valid),
                    ...r.order.filter((v) => !valid(v)),
                  ],
                  permanent: r.permanent.filter((c) => deck(size).includes(c)),
                });
              }}
            >
              {[24, 32, 36].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </label>
          <label>
            Раздача
            <select
              value={r.hand}
              onChange={(e) => update({ hand: Number(e.target.value) })}
            >
              <option value={0}>Вся колода</option>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n} с добором
                </option>
              ))}
            </select>
          </label>
        </div>
        {select("Кто начинает", "first", leads)}
        {check("clockwise", "Ход по часовой стрелке")}
      </details>
      <details>
        <summary>Козыри · {trumps[r.trump]}</summary>
        {select("Козырная масть", "trump", trumps)}
        <small>
          Постоянные козыри сильнее масти. Нажмите карту, чтобы убрать её.
          Добавляйте по порядку от самой сильной.
        </small>
        <div className="chips">
          {r.permanent.map((c, i) => (
            <button
              type="button"
              key={c}
              onClick={() =>
                update({ permanent: r.permanent.filter((x) => x !== c) })
              }
            >
              {i + 1}. {c} ×
            </button>
          ))}
        </div>
        <div className="grid">
          <select
            aria-label="Добавить козырь"
            value=""
            onChange={(e) =>
              update({
                permanent: [...r.permanent, card.parse(e.target.value)],
              })
            }
          >
            <option disabled value="">
              + Карта
            </option>
            {cards
              .filter((c) => !r.permanent.includes(c))
              .map((c) => (
                <option key={c}>{c}</option>
              ))}
          </select>
          <button type="button" onClick={() => update({ permanent: [] })}>
            Убрать все
          </button>
        </div>
      </details>
      <details>
        <summary>Ограничения ходов</summary>
        {check("follow", "Отвечать в масть при наличии")}
        {r.follow && check("force", "Без масти обязательно козырять")}
        {check("beat", "Перебивать, если возможно")}
        {mode === "TEAM_2V2" &&
          (r.force || r.beat) &&
          check("protectPartner", "Не заставлять бить, если берёт союзник")}
        {check("noTrumpLead", "Не заходить с козыря, пока есть другие карты")}
      </details>
      <details>
        <summary>Старшинство и цена карт</summary>
        <small>
          Сверху сильнейшие. Стрелка поднимает ранг на одну позицию. Справа
          указана цена.
        </small>
        {r.order.slice(0, r.size / 4).map((v, i) => (
          <div key={v} className="rankrow">
            <b>{v}</b>
            <button
              type="button"
              aria-label={"Повысить " + v}
              disabled={!i}
              onClick={() => {
                const order = [...r.order];
                [order[i], order[i - 1]] = [order[i - 1], order[i]];
                update({ order });
              }}
            >
              ↑
            </button>
            <input
              type="number"
              min={0}
              max={100}
              required
              aria-label={"Цена " + v}
              value={r.values[v]}
              onFocus={(e) => e.target.select()}
              onChange={(e) =>
                update({ values: { ...r.values, [v]: Number(e.target.value) } })
              }
            />
          </div>
        ))}
        {num("last", "Бонус за последнюю взятку")}
      </details>
      <details>
        <summary>Счёт и победа · до {r.target}</summary>
        {select("Как вести счёт", "scoring", scores)}
        {num("target", "До скольких играть", 1, 9999)}
        {r.scoring !== "raw" && (
          <>
            <div className="grid">
              {num("base", "Обычная запись", 1)}
              {num("zero", "Без взяток", 1)}
              {num("threshold", "Порог очков")}
              {num("low", "Не выше порога", 1)}
            </div>
            {check("doubleDraw", "После ничьей удвоить запись")}
          </>
        )}
      </details>
      <Summary r={r} mode={mode} />
      <div className="row">
        <button type="button" onClick={() => store(false)}>
          {confirm === "Перезаписать"
            ? "Точно перезаписать?"
            : exists
              ? "Обновить вариант"
              : "Сохранить вариант"}
        </button>
        {exists && (
          <button type="button" className="danger" onClick={() => store(true)}>
            {confirm === "Удалить" ? "Точно удалить?" : "Удалить"}
          </button>
        )}
      </div>
      <details>
        <summary>Перенести правила в другой профиль</summary>
        <small>
          Файл содержит только правила. Импорт заменит текущий черновик.
        </small>
        <button type="button" onClick={download}>
          Скачать JSON
        </button>
        <label>
          Открыть файл
          <input
            type="file"
            accept=".json,application/json"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void upload(file);
            }}
          />
        </label>
      </details>
      {message && <small role="status">{message}</small>}
      {!rules.safeParse(r).success && (
        <small className="danger">
          Укажите название и ненулевую стоимость хотя бы одной карты или
          последней взятки. Проверьте числа.
        </small>
      )}
    </fieldset>
  );
}

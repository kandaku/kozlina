import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { Check, Gem, Layers, WifiOff } from "lucide-react";
import {
  type Account,
  type Player,
  type Skin,
  type User,
  skinIds,
  skinPrice,
  skinNames,
} from "../shared";
import Avatar from "./Avatar";

// Keep the outer seat stationary for the deal and trick collection animations.
export function useTurnMotion(
  root: RefObject<HTMLElement | null>,
  turn?: number,
) {
  const previous = useRef(new Map<string, { x: number; y: number }>());
  useLayoutEffect(() => {
    const match = root.current;
    if (!match) return;
    const bounds = match.getBoundingClientRect();
    const animations: Animation[] = [];
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const positions = new Map<string, { x: number; y: number }>();
    for (const seat of match.querySelectorAll<HTMLElement>("[data-place]")) {
      const box = seat.getBoundingClientRect();
      const id = seat.dataset.place!;
      const x = box.left + box.width / 2 - bounds.left,
        y = box.top + box.height / 2 - bounds.top;
      const from = previous.current.get(id);
      positions.set(id, { x, y });
      if (!from || reduced || Math.abs(from.y - y) < 5) continue;
      const side = from.y < y ? 1 : -1;
      const dx = from.x - x,
        dy = from.y - y;
      animations.push(
        seat.firstElementChild!.animate(
          [
            { transform: `translate(${dx}px,${dy}px)` },
            {
              transform: `translate(${dx / 2 + side * 22}px,${dy / 2}px) scale(.93)`,
              opacity: 0.85,
            },
            { transform: "none" },
          ],
          { duration: 350, easing: "cubic-bezier(.3,0,.2,1)" },
        ),
      );
    }
    previous.current = positions;
    return () => animations.forEach((animation) => animation.cancel());
  }, [root, turn]);
}

type Props = {
  user: User & Partial<Player>;
  skin: string;
  count: number;
  score: number;
  target: number;
  points: number | null;
  tricks: number;
  mine?: boolean;
  children?: ReactNode;
};
export function PlayerCard({
  user,
  skin,
  count,
  score,
  target,
  points,
  tricks,
  mine,
  children,
}: Props) {
  return (
    <div className="player-panel" data-place={user.seat} data-team={user.team}>
      <div className="player-card" data-skin={skin}>
        {skin === "lights" && (
          <span className="bulbs" aria-hidden="true">
            {Array.from({ length: 24 }, (_, i) => (
              <i
                key={i}
                style={{
                  offsetDistance: (i * 100) / 24 + "%",
                  animationDelay: -(i % 7) * 0.32 + "s",
                }}
              />
            ))}
          </span>
        )}
        <div className="player-portrait">
          <Avatar user={user} />
          {children}
        </div>
        <div className="player-title">
          <b title={user.nickname}>{user.nickname}</b>
          {mine && <em>Вы</em>}
          {user.team && <em>К{user.team}</em>}
          {user.online === false && (
            <WifiOff size={15} aria-label="Нет связи" />
          )}
        </div>
        <strong>
          {score} <span>/ {target}</span>
        </strong>
        <div className="player-stats">
          <span className="card-count" aria-label={"Карт на руке: " + count}>
            <Layers size={14} />
            {count}
          </span>
          <span>{points === null ? "Очки скрыты" : "Очки " + points}</span>
          <span>Взятки {tricks}</span>
        </div>
      </div>
    </div>
  );
}

export function CardShop({
  user,
  choose,
  playing,
}: {
  user: Account;
  choose: (skin: Skin, buy: boolean) => void;
  playing: boolean;
}) {
  const [preview, setPreview] = useState(user.cardSkin);
  const selected = preview === user.cardSkin,
    owned = user.ownedSkins.includes(preview);
  const affordable = user.diamonds >= skinPrice;
  return (
    <div className="card-shop">
      <PlayerCard
        skin={preview}
        user={user}
        mine
        count={4}
        score={2}
        target={12}
        points={36}
        tricks={3}
      />
      <div className="skin-list">
        {skinIds.map((id) => (
          <button
            type="button"
            aria-pressed={preview === id}
            key={id}
            onClick={() => setPreview(id)}
          >
            <span className="skin-sample" data-skin={id} aria-hidden="true">
              ♣
            </span>
            {skinNames[id]}
            {id === user.cardSkin ? (
              <span className="equipped">
                <Check size={15} />
                Выбрано
              </span>
            ) : user.ownedSkins.includes(id) ? (
              <small>Куплено</small>
            ) : (
              <span className="diamonds">
                <Gem size={15} />
                {skinPrice}
              </span>
            )}
          </button>
        ))}
      </div>
      {playing && (
        <small>
          Новый стиль появится со следующей партии. Таймер хода продолжает идти.
        </small>
      )}
      <button
        className="primary"
        type="button"
        disabled={selected || (!owned && !affordable)}
        onClick={() => choose(preview, !owned)}
      >
        {selected ? (
          "Выбрано"
        ) : owned ? (
          "Выбрать"
        ) : affordable ? (
          <>
            <Gem size={17} />
            Купить и выбрать за {skinPrice} алмазов
          </>
        ) : (
          "Не хватает алмазов · " + (skinPrice - user.diamonds)
        )}
      </button>
    </div>
  );
}

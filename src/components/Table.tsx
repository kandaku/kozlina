import { Crown, Plus, Check, Ellipsis } from "lucide-react";
import { Room, Player } from "../shared";
import { modes, team } from "../game/modes";

import Avatar from "./Avatar";
export function position(index: number, count: number) {
  const angle = (index * 2 * Math.PI) / count;
  return {
    left: 50 + Math.sin(angle) * 37 + "%",
    top: 50 + Math.cos(angle) * 38 + "%",
  };
}
export default function Table({
  room: r,
  id,
  sit,
  manage,
}: {
  room: Room;
  id: string;
  sit?: (seat: number) => void;
  manage?: (player: Player) => void;
}) {
  const n = modes[r.gameMode].playerCount;
  const my = r.players.find((p) => p.id === id)?.seat ?? 0;
  const playing = r.status === "PLAYING";
  return (
    <div className="table">
      <div className="felt">
        <span>♣</span>КОЗЁЛ
      </div>
      {Array.from({ length: n }, (_, i) => {
        const seat = (my + i) % n,
          p = r.players.find((p) => p.seat === seat);
        const group = team(r.gameMode, seat);
        const admin = p && id === r.hostId && i !== 0 && !playing;
        return (
          <button
            key={seat}
            style={position(i, n)}
            data-team={group}
            className={"seat " + (!p ? "free" : "")}
            disabled={playing || (!!p && !admin)}
            onClick={() => (p ? manage?.(p) : sit?.(seat))}
          >
            {group && <small>Команда {group}</small>}
            {p ? (
              <>
                <b>
                  <Avatar user={p} />
                  {p.id === r.hostId && <Crown size={15} />} {p.nickname}
                  {i === 0 ? " (вы)" : ""}
                  {admin && <Ellipsis size={15} />}
                </b>
                <small>
                  <i className={p.online ? "dot" : "dot off"} />
                  {!p.online ? (
                    "Нет соединения"
                  ) : playing ? (
                    "В игре"
                  ) : p.isReady ? (
                    <>
                      <Check size={14} /> Готов
                    </>
                  ) : (
                    "Не готов"
                  )}
                </small>
              </>
            ) : (
              <>
                <Plus size={18} />
                Сесть · {seat + 1}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

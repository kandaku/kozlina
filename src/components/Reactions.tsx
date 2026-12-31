import { useEffect, useRef, useState, type RefObject } from "react";
import Image from "next/image";
import { Smile } from "lucide-react";
import type { Socket } from "socket.io-client";
import {
  reactions,
  type Reaction,
  type Events,
  type PlayerEvents,
} from "../shared";

export type Connection = RefObject<Socket<Events, PlayerEvents> | null>;
function Emoji({ id }: { id: Reaction }) {
  return (
    <Image
      unoptimized
      draggable={false}
      src={"/reactions/" + id + ".webp"}
      alt={reactions[id]}
      width={100}
      height={100}
    />
  );
}
export function useReactions(connection: Connection, gameId: string | null) {
  const [shown, setShown] = useState<
    Record<string, { id: Reaction; key: number }>
  >({});
  useEffect(() => {
    const socket = connection.current;
    if (!socket) return;
    const timers = new Map<string, number>();
    const receive: Events["game:reaction"] = (game, uid, id) => {
      if (game !== gameId) return;
      const key = Date.now();
      setShown((old) => ({ ...old, [uid]: { id, key } }));
      window.clearTimeout(timers.get(uid));
      timers.set(
        uid,
        window.setTimeout(() => {
          timers.delete(uid);
          setShown((old) => {
            const next = { ...old };
            delete next[uid];
            return next;
          });
        }, 3000),
      );
    };
    socket.on("game:reaction", receive);
    return () => {
      socket.off("game:reaction", receive);
      for (const timer of timers.values()) window.clearTimeout(timer);
    };
  }, [connection, gameId]);
  return function bubble(uid: string) {
    return (
      shown[uid] && (
        <span key={shown[uid].key} className="reaction-bubble" role="status">
          <Emoji id={shown[uid].id} />
        </span>
      )
    );
  };
}
export function ReactionPicker({
  send,
  connected,
}: {
  send: (id: Reaction) => void;
  connected: boolean;
}) {
  const [open, toggle] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (!root.current?.contains(e.target as Node)) toggle(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape") {
        toggle(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <div ref={root} className="reaction-picker">
      <button
        ref={trigger}
        aria-label="Реакции"
        title="Реакции"
        disabled={!connected}
        aria-expanded={open}
        onClick={() => toggle(!open)}
      >
        <Smile size={23} />
      </button>
      {open && (
        <div
          role="group"
          aria-label="Выберите реакцию"
          className="reaction-grid"
        >
          {(Object.keys(reactions) as Reaction[]).map((id) => (
            <button
              key={id}
              title={reactions[id]}
              disabled={!connected}
              onClick={() => {
                send(id);
                toggle(false);
                trigger.current?.focus({ preventScroll: true });
              }}
            >
              <Emoji id={id} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

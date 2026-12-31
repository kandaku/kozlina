import { useEffect, useRef, useState, type RefObject } from "react";
import type { Events, PlayerEvents, Room } from "../shared";
import type { Socket } from "socket.io-client";
export type Connection = RefObject<Socket<Events, PlayerEvents> | null>;

type Snapshot<View> = {
  play: View;
  revision: number;
  until: number | null;
  remaining: number;
};

function snapshot<View>(
  room: Room,
  play: View,
  serverTime: number,
  motionEnd: (view: View) => number,
): Snapshot<View> {
  return {
    play,
    revision: room.revision,
    remaining: Math.max(0, motionEnd(play) - serverTime),
    until:
      room.deadline === null ? null : Date.now() + room.deadline - serverTime,
  };
}

const noMotion = () => 0;

// Match is keyed by gameId. The room revision orders socket and REST responses alike.
export function useMatchState<View>(
  connection: Connection,
  room: Room,
  connected: boolean,
  motionEnd: (view: View) => number = noMotion,
) {
  const { code, gameId, revision } = room;
  const [state, set] = useState<Snapshot<View>>();
  const [error, fail] = useState(false);
  const [attempt, retry] = useState(0);
  const received = useRef(-1);
  useEffect(() => {
    const socket = connection.current;
    if (!socket) return;
    const update: Events["lobby:updated"] = (next, frame) => {
      if (!frame || next.gameId !== gameId || next.revision <= received.current)
        return;
      received.current = next.revision;
      set(snapshot(next, frame.play as View, frame.serverTime, motionEnd));
      fail(false);
    };
    socket.on("lobby:updated", update);
    return () => {
      socket.off("lobby:updated", update);
    };
  }, [connection, gameId, motionEnd]);

  useEffect(() => {
    if (received.current >= revision || !connected) return;
    const controller = new AbortController();
    async function load() {
      if (received.current >= revision) return;
      try {
        const res = await fetch("/api/games/" + code, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) throw Error();
        const data: Room & { play: View; serverTime: number } =
          await res.json();
        if (data.gameId !== gameId || !data.play || data.revision < revision)
          throw Error();
        if (controller.signal.aborted || received.current >= data.revision)
          return;
        received.current = data.revision;
        set(snapshot(data, data.play, data.serverTime, motionEnd));
        fail(false);
      } catch {
        if (!controller.signal.aborted && received.current < revision)
          fail(true);
      }
    }
    // A move's HTTP acknowledgement can arrive just before its private socket update.
    const timer = setTimeout(load, received.current === -1 ? 0 : 100);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [code, gameId, revision, attempt, connected, motionEnd]);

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
  return { state, error, refresh: () => retry((n) => n + 1) };
}

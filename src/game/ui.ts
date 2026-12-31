import type { ComponentType } from "react";
import type { Room } from "../shared";
import type { Connection } from "../components/useMatchState";
import type { GameSettings } from "./core";
import type { GameMode } from "./modes";

export type MatchProps = {
  userId: string;
  room: Room;
  connection: Connection;
  connected: boolean;
  send: (action: string, body: unknown) => void;
  exit: () => void;
  host: boolean;
};
type Draft = GameSettings["rules"];
export type GameUI = {
  Match: ComponentType<MatchProps>;
  Guide?: ComponentType<{ room: Room | null }>;
  Summary?: ComponentType<{ room: Room }>;
  Editor?: ComponentType<{
    value: Draft;
    set: (value: Draft) => void;
    mode: GameMode;
  }>;
  defaults: (mode: GameMode) => Draft;
  changeFormat?: (value: Draft, from: GameMode, to: GameMode) => Draft;
};

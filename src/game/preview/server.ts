import { GameConflict, type Engine } from "../engine";

export const previewEngine: Engine = {
  start: () => ({ state: { phase: "preview" }, deadline: null }),
  project: () => ({}),
  advance() {
    throw new GameConflict("В тестовой партии нет ходов");
  },
};

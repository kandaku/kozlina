import { z } from "zod";
import { formats, type GameMode } from "../modes";
const rules = z.strictObject({});
export const preview = {
  id: "preview",
  name: "Тестовая партия",
  formats,
  version: 1,
  bots: false,
  reactions: false,
  timerHint: null,
  endAction: "finish-preview",
  valid: (_mode: GameMode, input: unknown) => rules.safeParse(input).success,
} as const;

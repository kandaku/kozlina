import { formats, type GameMode } from "../modes";
import { rules, variantName } from "./rules";

export const kozel = {
  id: "kozel",
  name: "Козёл",
  formats,
  version: 1,
  bots: true,
  reactions: true,
  timerHint: "По истечении времени сервер сам выберет карту или козырь.",
  endAction: "return",
  valid(mode: GameMode, input: unknown) {
    const result = rules.safeParse(input);
    return result.success && (!result.data.shaha || mode === "DUEL");
  },
} as const;

// Existing personal variants at /api/presets belong to this mode.
export const kozelPresets = { rules, name: variantName };

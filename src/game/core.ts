import { z } from "zod";
import { format, type GameMode } from "./modes";
import { preview } from "./preview/definition";
import { kozel } from "./kozel/definition";
import { defaultTurnSeconds } from "./timing";

export type Participant = {
  id: string;
  nickname: string;
  seat: number;
  team: number | null;
};
export { kozelPresets as legacyPresets } from "./kozel/definition";
type Definition = {
  id: string;
  name: string;
  version: number;
  formats: GameMode[];
  bots: boolean;
  reactions: boolean;
  timerHint: string | null;
  endAction: "return" | "finish-preview";
  valid: (format: GameMode, input: unknown) => boolean;
};
export const rulesets = [kozel, preview] satisfies Definition[];
export const defaultRuleset = kozel;
export type RulesetId = (typeof rulesets)[number]["id"];
export function ruleset(id: string) {
  const match = rulesets.find((rule) => rule.id === id);
  if (!match) throw new Error("Неизвестный режим игры");
  return match;
}
const baseSettings = z.strictObject({
  turnTimeLimit: z
    .number()
    .int()
    .min(5)
    .max(180)
    .nullable()
    .default(defaultTurnSeconds),
  reconnectTimeout: z.number().int().min(30).max(600).default(120),
  rules: z.record(z.string(), z.json()).default({}),
});
export const config = z
  .strictObject({
    gameMode: format,
    rulesetId: z.string(),
    rulesetVersion: z.number().int(),
    settings: baseSettings,
  })
  .refine(
    (c) =>
      rulesets.some(
        (r) =>
          r.id === c.rulesetId &&
          r.version === c.rulesetVersion &&
          r.formats.includes(c.gameMode) &&
          r.valid(c.gameMode, c.settings.rules),
      ),
    "Разновидность или параметры недоступны для этого формата",
  );
export type GameConfig = z.infer<typeof config>;
export type GameSettings = GameConfig["settings"];

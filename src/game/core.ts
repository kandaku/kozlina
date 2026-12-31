import { z } from "zod";
import { format, formats, GameMode } from "./modes";
import { preview } from "./preview";
import { rules } from "./rules";
import { defaultTurnSeconds } from "./timing";

export type Participant = {
  id: string;
  nickname: string;
  seat: number;
  team: number | null;
};
export interface Engine<State, Public, Personal, Action, Rules> {
  initial(players: Participant[], rules: Rules): State;
  apply(state: State, actor: string, action: Action): State;
  publicState(state: State): Public;
  personalState(state: State, actor: string): Personal;
}
export const kozel = { id: "kozel", name: "Козёл", formats, version: 1, rules };
export const rulesets = [kozel, preview];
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
      (!c.settings.rules.shaha || c.gameMode === "DUEL") &&
      rulesets.some(
        (r) =>
          r.id === c.rulesetId &&
          r.version === c.rulesetVersion &&
          r.formats.includes(c.gameMode) &&
          r.rules.safeParse(c.settings.rules).success,
      ),
    "Разновидность или параметры недоступны для этого формата",
  );
export type GameConfig = z.infer<typeof config>;
export type GameSettings = GameConfig["settings"];
export type Ruleset<State, Public, Personal, Action, Rules> = {
  id: string;
  version: number;
  name: string;
  formats: GameMode[];
  rules: z.ZodType<Rules>;
  engine: Engine<State, Public, Personal, Action, Rules>;
};

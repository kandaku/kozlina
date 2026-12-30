import { z } from "zod";
import { formats } from "./modes";
import type { Ruleset } from "./core";
type State = { phase: "preview" };
export const preview: Ruleset<
  State,
  State,
  Record<string, never>,
  never,
  Record<string, never>
> = {
  id: "preview",
  version: 1,
  name: "Тестовая партия",
  formats,
  rules: z.strictObject({}),
  engine: {
    initial: () => ({ phase: "preview" as const }),
    apply: () => {
      throw new Error("В тестовой партии нет ходов");
    },
    publicState: (state) => ({ phase: state.phase }),
    personalState: () => ({}),
  },
};

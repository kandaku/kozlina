import type { GameUI } from "../../ui";
import { presets, rules, shaha, type Rules } from "../rules";
import Match from "./Match";
import Guide from "./Guide";
import Variants, { Summary } from "./Variants";

export const kozelUI: GameUI = {
  Match,
  Guide,
  defaults: (mode) => (mode === "DUEL" ? shaha : presets[0]),
  changeFormat(value, from, to) {
    if (to !== "DUEL" && value.shaha) return presets[0];
    if (to === "DUEL" && from !== "DUEL" && value === presets[0]) return shaha;
    return value;
  },
  Summary: ({ room }) => (
    <Summary r={rules.parse(room.settings.rules)} mode={room.gameMode} />
  ),
  // Drafts can temporarily be invalid while typing a name.
  Editor: ({ value, set, mode }) => (
    <Variants r={value as Rules} set={set} mode={mode} />
  ),
};

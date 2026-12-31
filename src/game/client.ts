import type { RulesetId } from "./core";
import type { GameUI } from "./ui";
import { kozelUI } from "./kozel/ui";
import { previewUI } from "./preview/ui";

export const gameUI: Record<RulesetId, GameUI> = {
  kozel: kozelUI,
  preview: previewUI,
};

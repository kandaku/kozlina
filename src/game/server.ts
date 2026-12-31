import { ruleset, type RulesetId } from "./core";
import type { Engine } from "./engine";
import { kozelEngine } from "./kozel/server";
import { previewEngine } from "./preview/server";

// Keep this registry out of the browser bundle.
const engines: Record<RulesetId, Engine> = {
  kozel: kozelEngine,
  preview: previewEngine,
};

export function engineFor(room: { rulesetId: string; rulesetVersion: number }) {
  const definition = ruleset(room.rulesetId);
  if (definition.version !== room.rulesetVersion)
    throw new Error("Неизвестная версия игры");
  return engines[definition.id];
}

import { z } from "zod";
export const modes = {
  DUEL: { name: "1×1", playerCount: 2, teamSize: 1 },
  FREE_FOR_ALL_3: { name: "1×1×1", playerCount: 3, teamSize: 1 },
  FREE_FOR_ALL_4: { name: "1×1×1×1", playerCount: 4, teamSize: 1 },
  TEAM_2V2: { name: "2×2", playerCount: 4, teamSize: 2 },
} as const;
export type GameMode = keyof typeof modes;
export const formats = Object.keys(modes) as GameMode[];
export const format = z.enum(formats);
export function team(mode: GameMode, seat: number) {
  const { playerCount, teamSize } = modes[mode];
  return teamSize > 1 ? (seat % (playerCount / teamSize)) + 1 : null;
}

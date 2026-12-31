export const defaultTurnSeconds = 60;
export const botDelayMs = 1200;
export const autoPlacementMs = 850;
export const dealMs = 1800;
export const holdMs = 2200;
export const collectMs = 650;
export const drawMs = 550;
export type Motion = { kind: "deal" | "collect"; until: number; draw: boolean };

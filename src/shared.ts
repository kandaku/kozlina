import { z } from "zod";
import { config, GameConfig, Participant } from "./game/core";
import type { GameMode } from "./game/modes";
const clean = (max: number) =>
  z
    .string()
    .max(256)
    .regex(/^[^\p{Cc}\p{Cf}]*$/u)
    .transform((v) => v.trim().replace(/ +/gu, " "))
    .pipe(z.string().min(2).max(max));
export const profile = z.strictObject({ nickname: clean(20) });
export const roomCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-HJ-NP-Z2-9]{6}$/);
export const privacy = {
  PUBLIC: "Публичная",
  UNLISTED: "По приглашению",
  PRIVATE: "С паролем",
};
export const password = z.string().max(128).optional();
export const options = config.safeExtend({
  name: clean(48),
  visibility: z.enum(["PUBLIC", "UNLISTED", "PRIVATE"]),
  password,
});
export type Options = z.infer<typeof options>;
export type User = { id: string; nickname: string; avatarId?: string | null };
export const skinIds = [
  "classic",
  "lights",
  "aurora",
  "royal",
  "sakura",
] as const;
export type Skin = (typeof skinIds)[number];
export const skinNames: Record<Skin, string> = {
  classic: "Классика",
  lights: "Гирлянда",
  aurora: "Северное сияние",
  royal: "Золотая масть",
  sakura: "Сакура",
};
export const skinPrice = 15;
export type Account = User & {
  diamonds: number;
  cardSkin: Skin;
  ownedSkins: Skin[];
};
export const winReward = 15;
export const reactions = {
  "006": "Улыбка",
  "009": "Класс",
  "011": "Круто",
  "013": "Удивление",
  "014": "Волнение",
  "017": "Без слов",
  "019": "Недоумение",
  "020": "Хитрая улыбка",
  "021": "Злость",
  "024": "Задумался",
  "026": "Цветы",
} as const;
export type Reaction = keyof typeof reactions;
export interface PlayerEvents {
  "game:react": (gameId: string, reaction: Reaction) => void;
}
export type Player = Participant &
  User & {
    isReady: boolean;
    online: boolean;
    isBot: boolean;
    cardSkin: string;
  };
export type Room = GameConfig &
  Pick<Options, "name" | "visibility"> & {
    code: string;
    hostId: string;
    players: Player[];
    revision: number;
    status: "WAITING" | "PLAYING";
    gameId: string | null;
    deadline: number | null;
  };
export type Listing = {
  code: string;
  name: string;
  host: string;
  gameMode: GameMode;
  rulesetId: string;
  count: number;
  status: string;
};
export type Current = Pick<Room, "code" | "status"> | null;
export type ApiError = { error: { message: string; code: string } };
export type ChatMessage = {
  id: number;
  gameId: string;
  userId: string;
  text: string;
  createdAt: string;
};
export interface Events {
  "chat:message": (message: ChatMessage) => void;
  "game:reaction": (gameId: string, userId: string, reaction: Reaction) => void;
  "lobby:updated": (
    room: Room,
    frame?: { play: unknown; serverTime: number },
  ) => void;
  "lobby:removed": (code: string, reason: string) => void;
  "lobbies:updated": () => void;
  "session:end": () => void;
  "account:updated": () => void;
}

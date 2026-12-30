import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";

import { parse, serialize } from "cookie";
import { db, Fault } from "./db";

const lifetime = 30 * 86400;
const key = "kozel";
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export function cookie(token = "") {
  return serialize(key, token, {
    httpOnly: true,
    secure: process.env.APP_URL?.startsWith("https:"),
    sameSite: "lax",
    path: "/",
    maxAge: token ? lifetime : 0,
  });
}
export async function guest(nickname: string) {
  const token = randomBytes(32).toString("base64url");
  const user = await db.user.create({
    data: {
      nickname,
      sessions: {
        create: {
          tokenHash: digest(token),
          expiresAt: new Date(Date.now() + lifetime * 1000),
        },
      },
    },
    select: { id: true, nickname: true },
  });
  return { user, header: cookie(token) };
}
export async function session(header?: string) {
  const token = parse(header ?? "")[key];
  if (!token) return null;
  const s = await db.session.findUnique({
    where: { tokenHash: digest(token) },
    include: { user: { select: { id: true, nickname: true } } },
  });
  return s && s.expiresAt.getTime() > Date.now() ? s : null;
}
export function unauthorized(): never {
  throw new Fault(401, "Сессия истекла. Введите никнейм.");
}
// Bound scrypt memory usage on a single small instance.
let queue = Promise.resolve();
let waiting = 0;
async function hash(password: string, salt: string) {
  if (waiting >= 5)
    throw new Fault(429, "Проверка пароля занята. Повторите через секунду.");
  waiting++;
  const task = queue.then(
    () =>
      new Promise<Buffer>((resolve, reject) =>
        scrypt(
          password,
          salt,
          64,
          { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
          (err, key) => (err ? reject(err) : resolve(key)),
        ),
      ),
  );
  queue = task.then(
    () => {},
    () => {},
  );
  const bytes = await task.finally(() => {
    waiting--;
  });
  return bytes.toString("hex");
}
export async function protect(password: string) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + (await hash(password, salt));
}
export async function matches(password: string, encoded: string) {
  const [salt, value] = encoded.split(":");
  return timingSafeEqual(
    Buffer.from(value),
    Buffer.from(await hash(password, salt)),
  );
}

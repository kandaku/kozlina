import {
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  timingSafeEqual,
} from "node:crypto";

import { SignJWT, jwtVerify, errors } from "jose";
import { parse, serialize } from "cookie";
import { db, Fault } from "./db";

const lifetime = 30 * 86400;
export const accountSelect = {
  id: true,
  nickname: true,
  avatarId: true,
  diamonds: true,
  cardSkin: true,
  ownedSkins: true,
} as const;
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
const issuer = "kozel";
const audience = "kozel-web";
const algorithm = "HS256";
let signingKey: Uint8Array | undefined;
async function secret() {
  if (signingKey) return signingKey;
  if (process.env.JWT_SECRET) {
    const value = Buffer.from(process.env.JWT_SECRET);
    if (value.length < 32) throw Error("JWT_SECRET must be at least 32 bytes");
    signingKey = value;
  } else {
    // Existing deployments without a configured key must survive restarts.
    const row = await db.signingKey.upsert({
      where: { id: issuer },
      update: { id: issuer },
      create: { id: issuer, secret: randomBytes(32) },
    });
    signingKey = row.secret;
  }
  return signingKey;
}
export function nicknameKey(name: string) {
  return name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}
export async function authenticate(
  nickname: string,
  password: string,
  register: boolean,
) {
  if (Array.from(password).length < 5)
    throw new Fault(400, "Пароль должен содержать минимум 5 символов.");
  const normalized = nicknameKey(nickname);
  const existing = register
    ? null
    : await db.user.findUnique({
        where: { nicknameKey: normalized },
        select: {
          ...accountSelect,
          passwordHash: true,
        },
      });
  if (!register) {
    const valid = await matches(
      password,
      existing?.passwordHash ?? "0".repeat(32) + ":" + "0".repeat(128),
    );
    if (!existing || !valid)
      throw new Fault(401, "Неверный никнейм или пароль.");
  }
  const user = existing
    ? {
        id: existing.id,
        nickname: existing.nickname,
        avatarId: existing.avatarId,
        diamonds: existing.diamonds,
        cardSkin: existing.cardSkin,
        ownedSkins: existing.ownedSkins,
      }
    : {
        id: randomUUID(),
        nickname,
        diamonds: 0,
        cardSkin: "classic",
        ownedSkins: ["classic"],
      };
  const sid = randomUUID();
  const issued = Math.floor(Date.now() / 1000);
  const exp = issued + lifetime;
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: algorithm, typ: "JWT" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(user.id)
    .setJti(sid)
    .setIssuedAt(issued)
    .setExpirationTime(exp)
    .sign(await secret());
  const data = {
    id: sid,
    tokenHash: digest(token),
    expiresAt: new Date(exp * 1000),
  };
  if (register) {
    await db.user.create({
      data: {
        ...user,
        nicknameKey: normalized,
        passwordHash: await protect(password),
        sessions: { create: data },
      },
      select: { id: true },
    });
  } else {
    await db.session.create({ data: { ...data, userId: user.id } });
  }
  return { user, header: cookie(token) };
}
export async function session(header?: string) {
  const token = parse(header ?? "")[key];
  if (!token || token.split(".").length !== 3) return null;
  try {
    const { payload } = await jwtVerify(token, await secret(), {
      algorithms: [algorithm],
      typ: "JWT",
      issuer,
      audience,
      requiredClaims: ["sub", "jti", "iat", "exp"],
      maxTokenAge: lifetime,
    });
    if (!payload.sub || !payload.jti) return null;
    const s = await db.session.findUnique({
      where: { id: payload.jti, userId: payload.sub, tokenHash: digest(token) },
      include: {
        user: {
          select: accountSelect,
        },
      },
    });
    return s && s.expiresAt.getTime() > Date.now() ? s : null;
  } catch (e) {
    if (e instanceof errors.JOSEError) return null;
    throw e;
  }
}
export function unauthorized(): never {
  throw new Fault(401, "Сессия истекла. Войдите снова.");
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

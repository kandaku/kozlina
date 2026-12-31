import { get } from "node:https";
import { lookup } from "node:dns";
import type { IncomingMessage } from "node:http";
import ipaddr from "ipaddr.js";
import sharp from "sharp";
import { Fault } from "./db";

const max = 5 * 1024 * 1024;
const tooLarge = () => new Fault(413, "Выберите картинку до 5 МБ.");
const invalid = () =>
  new Fault(400, "Нужна картинка JPEG, PNG, GIF или WebP до 25 мегапикселей.");

async function download(
  url: URL,
  signal: AbortSignal,
  redirects = 3,
): Promise<Buffer> {
  // Resolve inside the connection so the checked address is the one used.
  if (
    url.href.length > 4096 ||
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hostname.includes(":") ||
    ipaddr.isValid(url.hostname)
  )
    throw invalid();
  const res = await new Promise<IncomingMessage>((resolve, reject) => {
    get(
      url,
      {
        signal,
        agent: false,
        family: 4,
        headers: { Accept: "image/*" },
        lookup(host, _, done) {
          lookup(host, { family: 4 }, (err, address) => {
            if (err || ipaddr.parse(address).range() !== "unicast")
              return done(err ?? Error("Invalid address"), "", 4);
            done(null, address, 4);
          });
        },
      },
      resolve,
    ).on("error", reject);
  });
  try {
    if (
      redirects &&
      [301, 302, 303, 307, 308].includes(res.statusCode ?? 0) &&
      res.headers.location
    )
      return download(
        new URL(res.headers.location, url),
        signal,
        redirects - 1,
      );
    if (res.statusCode !== 200) throw invalid();
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of res) {
      size += chunk.length;
      if (size > max) throw tooLarge();
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } finally {
    res.destroy();
  }
}

export async function thumbnail(input: string) {
  let bytes: Buffer;
  if (input.startsWith("data:image/")) {
    if (!/^data:image\/[\w.+-]*;base64,/.test(input)) throw invalid();
    bytes = Buffer.from(input.slice(input.indexOf(",") + 1), "base64");
  } else {
    try {
      bytes = await download(new URL(input), AbortSignal.timeout(9000));
    } catch (e) {
      if (e instanceof Fault && e.status === 413) throw e;
      throw new Fault(
        400,
        "Не удалось загрузить фото. Укажите прямую HTTPS-ссылку на картинку.",
      );
    }
  }
  if (bytes.length > max) throw tooLarge();
  const magic = bytes.subarray(0, 4).toString("hex");
  if (
    !magic.startsWith("ffd8ff") &&
    !["89504e47", "47494638", "52494646"].includes(magic)
  )
    throw invalid();
  try {
    const img = sharp(bytes, { limitInputPixels: 25000000 });
    if (!["jpeg", "png", "gif", "webp"].includes((await img.metadata()).format))
      throw invalid();
    for (const [size, quality] of [
      [160, 84],
      [112, 70],
      [80, 60],
    ]) {
      const result = await img
        .clone()
        .rotate()
        .resize(size, size, { fit: "cover" })
        .webp({ quality })
        .toBuffer();
      if (result.length <= 24000) return result;
    }
    throw invalid();
  } catch {
    throw invalid();
  }
}

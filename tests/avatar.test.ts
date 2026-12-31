import { test } from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { Readable } from "node:stream";
import sharp from "sharp";
import { thumbnail } from "../src/server/avatar";

test("HTTPS-аватар после редиректа сжимается до 24 КБ без метаданных", async (t) => {
  const png = await sharp({
    create: { width: 640, height: 420, channels: 3, background: "red" },
  })
    .withMetadata()
    .png()
    .toBuffer();
  const paths: string[] = [];
  t.mock.method(
    https,
    "get",
    (url: URL, _options: unknown, resolve: (stream: Readable) => void) => {
      paths.push(url.pathname);
      const redirect = url.pathname === "/photo";
      const response = Object.assign(Readable.from(redirect ? [] : [png]), {
        statusCode: redirect ? 302 : 200,
        headers: { location: "/original.png" },
      });
      resolve(response);
      return response;
    },
  );
  const image = await thumbnail("https://images.example.org/photo");
  assert.deepEqual(paths, ["/photo", "/original.png"]);
  const meta = await sharp(image).metadata();
  assert.equal(meta.width, 160);
  assert.equal(meta.height, 160);
  assert.equal(meta.format, "webp");
  assert.equal(meta.exif, undefined);
  assert(image.length <= 24000);
});

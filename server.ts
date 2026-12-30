import { createServer } from "node:http";
import { loadEnvConfig } from "@next/env";
import next from "next";

let temporary: { stop(): Promise<void> } | undefined;

async function main() {
  const dev = !process.argv.includes("--production");
  Object.assign(process.env, { NODE_ENV: dev ? "development" : "production" });
  if (dev && process.argv.includes("--demo")) {
    const { database } = await import("./tests/database");
    temporary = await database();
    console.log(
      "Демо на временном PostgreSQL. После остановки данные удалятся.",
    );
  }
  loadEnvConfig(process.cwd(), dev);
  const { db } = await import("./src/server/db");
  const { api } = await import("./src/server/api");
  const { realtime } = await import("./src/server/realtime");
  const port = Number(process.env.PORT ?? 3000);
  const origin = new URL(process.env.APP_URL ?? "http://localhost:" + port)
    .origin;
  const app = next({ dev, hostname: "0.0.0.0", port, webpack: true });
  await app.prepare();
  const handler = app.getRequestHandler();
  const http = createServer((req, res) => void handler(req, res));
  const hub = realtime(http, origin);
  Object.assign(process, { kozelApi: api(hub, origin) });
  await hub.recover();
  http.listen(port, "0.0.0.0", () => console.log("Козёл", origin));
  async function close() {
    setTimeout(() => process.exit(1), 10000).unref();
    await hub.close();
    await app.close();
    await db.$disconnect();
    await temporary?.stop();
    process.exit(0);
  }
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
  if (process.send) process.once("disconnect", close);
}
main().catch(async (e) => {
  console.error(e);
  await temporary?.stop();
  process.exit(1);
});

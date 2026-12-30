import EmbeddedPostgres from "embedded-postgres";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
export async function database() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  probe.close();
  if (!address || typeof address === "string")
    throw Error("Нет порта PostgreSQL");
  const port = address.port;
  const password = randomBytes(16).toString("hex");
  const databaseDir = mkdtempSync(join(tmpdir(), "kozel-"));
  const pg = new EmbeddedPostgres({
    databaseDir,
    port,
    password,
    persistent: false,
    authMethod: "scram-sha-256",
    initdbFlags: ["--locale=C", "--encoding=UTF8"],
    onLog: () => {},
  });
  const url =
    "postgresql://postgres:" + password + "@127.0.0.1:" + port + "/postgres";
  Object.assign(process.env, { DATABASE_URL: url, DIRECT_URL: url });
  await pg.initialise();
  const win = process.platform === "win32";
  const ctl = (...args: string[]) =>
    execFileSync(
      "node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe",
      ["-D", databaseDir, "-w", ...args],
      { windowsHide: true, stdio: "inherit" },
    );
  if (win)
    ctl("start", "-l", join(databaseDir, "postgres.log"), "-o", "-p " + port);
  else await pg.start();
  const stop = async () => {
    if (!win) return pg.stop();
    ctl("stop", "-m", "fast");
    rmSync(databaseDir, { recursive: true, maxRetries: 5 });
  };
  try {
    execFileSync(
      process.execPath,
      ["node_modules/prisma/build/index.js", "migrate", "deploy"],
      { stdio: "inherit" },
    );
  } catch (e) {
    await stop();
    throw e;
  }
  return { stop };
}

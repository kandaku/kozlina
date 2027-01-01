import { chromium, Page } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { database } from "./database";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import type { GameState } from "../src/game/kozel/engine";
import { deck } from "../src/game/kozel/rules";

async function smoke() {
  const dev = process.argv.includes("--dev");
  const pg = dev ? null : await database();
  const port = "4127",
    url = "http://localhost:" + port;
  const start = () =>
    spawn(
      process.execPath,
      ["--import", "tsx", "server.ts", dev ? "--demo" : "--production"],
      {
        stdio: ["ignore", "inherit", "inherit", "ipc"],
        env: { ...process.env, PORT: port, APP_URL: url },
      },
    );
  let server = start();
  try {
    for (let i = 0; i < 80; i++) {
      if (server.exitCode !== null) throw Error("Сервер остановлен");
      if (
        await fetch(url + "/api/health")
          .then((r) => r.ok)
          .catch(() => false)
      )
        break;
      await delay(500);
    }
    assert.equal((await fetch(url + "/api/auth/me")).status, 401);
    const browser = await chromium.launch({
      channel: process.platform === "win32" ? "msedge" : undefined,
    });
    try {
      const a = await browser.newPage(),
        b = await browser.newPage({
          viewport: { width: 375, height: 812 },
          isMobile: true,
          hasTouch: true,
        });
      const touch = await b.context().newCDPSession(b);
      async function login(p: Page, path: string, name: string) {
        p.on("pageerror", console.error);
        p.setDefaultTimeout(Number(process.env.BROWSER_TIMEOUT_MS) || 12000);
        await p.goto(url + path);
        await click(p, "Регистрация");
        await p.getByLabel("Ваш никнейм").fill(name);
        await p.getByLabel("Пароль", { exact: true }).fill("п а!5");
        await click(p, "Создать аккаунт");
      }
      const click = (p: Page, name: string) =>
        p.getByRole("button", { name, exact: true }).last().click();
      await login(a, "/", "Миша");
      await a.locator(".join button").waitFor();
      for (const width of [320, 375, 768, 1280]) {
        await a.setViewportSize({ width, height: 800 });
        assert(
          await a.locator(".join button").evaluate((button) => {
            const range = document.createRange();
            range.selectNodeContents(button.firstChild!);
            const brand = document.querySelector("header .brand")!;
            return (
              range.getClientRects().length === 1 &&
              button.scrollWidth <= button.clientWidth &&
              parseFloat(getComputedStyle(brand).paddingLeft) > 0 &&
              document.documentElement.scrollWidth <= innerWidth
            );
          }),
        );
      }
      await a.setViewportSize({ width: 1280, height: 720 });
      await a.locator(".profile-link").click();
      const upload = async (page: Page) => {
        await page.locator('input[type="file"]').setInputFiles({
          name: "avatar.png",
          mimeType: "image/png",
          buffer: Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
          ),
        });
      };
      const savePhoto = async (page: Page) => {
        await page.locator(".avatar-editor img").waitFor();
        await click(page, "Сохранить");
        await page
          .locator(".profile-link img")
          .evaluate((img: HTMLImageElement) => img.decode());
      };
      await upload(a);
      await savePhoto(a);
      await a.locator(".profile-link").click();
      await click(a, "Выйти из аккаунта");
      await a.getByLabel("Ваш никнейм").fill("миша");
      await a.getByLabel("Пароль", { exact: true }).fill("п а!5");
      await a.locator(".account form .primary").click();
      await a.locator(".profile-link img").waitFor();
      if (pg && process.argv.includes("--defense")) {
        await click(a, "Создать лобби");
        assert.equal(await a.getByLabel("Таймер хода").inputValue(), "60");
        assert(
          !(await a
            .getByLabel("Шаха в ответе забирает всю взятку")
            .isChecked()),
        );
        await click(a, "Создать лобби");
        await a.waitForURL("**/lobby/*");
        await login(b, new URL(a.url()).pathname, "Катя");
        await click(b, "Присоединиться");
        await b.locator(".seat img").waitFor();
        await b.locator(".profile-link").click();
        if (process.env.TEST_AVATAR_URL) {
          await b.locator("#avatar-link").fill(process.env.TEST_AVATAR_URL);
          await click(b, "Показать");
        } else await upload(b);
        if (process.env.CAPTURE_MOBILE) {
          await b.locator(".avatar-editor img").waitFor();
          await b.screenshot({ path: ".test-avatar.png" });
        }
        await savePhoto(b);
        await a.locator(".seat img").nth(1).waitFor();
        await click(b, "Я готов");
        await click(a, "Я готов");
        await click(a, "Начать игру");
        await b.waitForURL("**/game/*");
        await a.locator(".match").waitFor();
        await a.locator(".chat-side").waitFor();
        for (const width of [1920, 1440, 1366, 1024, 1280]) {
          await a.setViewportSize({
            width,
            height: width === 1920 ? 910 : 720,
          });
          const fits = await a.evaluate(() => {
            const center = document.documentElement.clientWidth / 2;
            return (
              [".match", "header .row", ".roomTitle"].every((selector) => {
                const box = document
                  .querySelector(selector)!
                  .getBoundingClientRect();
                return Math.abs(box.left + box.width / 2 - center) < 1;
              }) &&
              document.querySelector(".chat-side")!.getBoundingClientRect()
                .right <
                document.querySelector(".match")!.getBoundingClientRect()
                  .left &&
              document.documentElement.scrollWidth <= innerWidth
            );
          });
          assert(fits, "Centered table and separate chat at " + width);
          if (width === 1920 && process.env.CAPTURE_MOBILE)
            await a.screenshot({ path: ".test-chat-wide.png" });
        }
        await a.locator(".chat-side input").fill("Привет, Катя!");
        await a.locator(".chat-side input").press("Enter");
        await b
          .locator(".chat-launch b")
          .getByText("1", { exact: true })
          .waitFor();
        await b.reload();
        await b.locator(".chat-launch b").waitFor();
        await b.locator(".chat-launch").click();
        await b.getByText("Привет, Катя!").waitFor();
        await b.locator(".match-chat input").fill("Привет со смартфона");
        await b.getByLabel("Отправить сообщение").click();
        await a.getByText("Привет со смартфона").waitFor();
        if (process.env.CAPTURE_MOBILE) {
          await a.screenshot({ path: ".test-chat.png" });
          await b.screenshot({ path: ".test-mobile-chat.png" });
        }
        await b.getByLabel("Закрыть чат").click();
        await b.locator(".chat-launch b").waitFor({ state: "detached" });
        assert.equal(await a.locator(".chat-line").count(), 2);
        await a
          .locator(".chat-side input")
          .fill("Длинное сообщение ".repeat(26));
        await a.locator(".chat-side input").press("Enter");
        await b.locator(".chat-launch b").waitFor();
        await a.locator(".chat-side input").fill("Ещё одно сообщение");
        await a.locator(".chat-side input").press("Enter");
        await b
          .locator(".chat-launch b")
          .getByText("2", { exact: true })
          .waitFor();
        await b.locator(".chat-launch").click();
        await b.getByText("Ещё одно сообщение").waitFor();
        await b.getByLabel("Закрыть чат").click();
        // Use the isolated database created above to guarantee two valid pairs.
        const { db } = await import("../src/server/db");
        try {
          assert.equal(
            new URL(process.env.DATABASE_URL!).hostname,
            "127.0.0.1",
          );
          await db.user.update({
            where: { nicknameKey: "катя" },
            data: { diamonds: 15 },
          });
          const record = await db.game.findFirstOrThrow();
          const state = record.state as unknown as GameState;
          state.turn = 0;
          state.trump = "♠";
          state.shown = "7♠";
          state.hands = [
            ["Д♦", "К♦", "Д♥", "6♠"],
            ["К♠", "Т♠", "В♦", "Д♣"],
          ];
          state.stock = deck(36).filter((c) => !state.hands.flat().includes(c));
          await db.game.update({ where: { id: record.id }, data: { state } });
        } finally {
          await db.$disconnect();
        }
        await Promise.all([a.reload(), b.reload()]);
        const put = async (card: string, step: number) => {
          await a
            .locator('[data-card="' + card + '"]:enabled')
            .dragTo(a.locator(".arena"));
          for (const page of [a, b])
            await page.locator('.match[data-step="' + step + '"]').waitFor();
          assert.equal(await b.locator(".playingcard:enabled").count(), 0);
        };
        await a.locator('[data-card="Д♦"]:enabled').waitFor();
        const wild = a.locator('[data-card="6♠"]');
        assert.equal(await wild.getAttribute("data-trump"), "false");
        assert.equal(
          await wild.evaluate((el) => getComputedStyle(el, "::after").content),
          "none",
        );
        assert.equal(
          await wild
            .locator(".face")
            .evaluate((el) => getComputedStyle(el).backgroundColor),
          "rgb(237, 227, 255)",
        );
        assert.equal(
          await b.locator('[data-card="К♠"]').getAttribute("data-trump"),
          "true",
        );
        for (const page of [a, b]) {
          await page.locator('.scoreboard [data-place="1"] img').waitFor();
          await page.locator('.table-head [data-place="0"] img').waitFor();
          assert.equal(
            await page.locator(".table-head .card-count").textContent(),
            "4",
          );
          assert.equal(
            await page.locator("header .diamonds").textContent(),
            page === b ? "15" : "0",
          );
        }
        await b.locator(".profile-link").click();
        await click(b, "Карточки");
        for (const [name, id] of [
          ["Северное сияние", "aurora"],
          ["Золотая масть", "royal"],
          ["Сакура", "sakura"],
        ]) {
          await b
            .locator(".skin-list button")
            .filter({ hasText: name })
            .click();
          const preview = b.locator(".card-shop .player-card");
          assert.equal(await preview.getAttribute("data-skin"), id);
          if (process.env.CAPTURE_MOBILE)
            await preview.screenshot({ path: ".test-" + id + ".png" });
        }
        await b
          .locator(".skin-list button")
          .filter({ hasText: "Гирлянда" })
          .click();
        if (process.env.CAPTURE_MOBILE)
          await b.screenshot({ path: ".test-shop.png" });
        await click(b, "Купить и выбрать за 15 алмазов");
        await b.locator(".card-shop .primary:disabled").waitFor();
        await click(b, "Отмена");
        assert.equal(await b.locator("header .diamonds").textContent(), "0");
        assert.equal(
          await b.locator(".scoreboard .player-card").getAttribute("data-skin"),
          "classic",
        );
        if (process.env.CAPTURE_MOBILE)
          await b.screenshot({ path: ".test-panels.png" });
        await click(b, "Реакции");
        const menu = b.locator(".reaction-grid");
        await menu.waitFor();
        assert.equal(await menu.locator("button").count(), 11);
        const box = await menu.boundingBox(),
          anchor = await b.locator(".reaction-picker").boundingBox();
        assert(box && anchor && box.y + box.height <= anchor.y && box.x >= 0);
        if (process.env.CAPTURE_MOBILE)
          await b.screenshot({ path: ".test-reactions.png" });
        await b.locator(".hand-label small").click();
        await menu.waitFor({ state: "hidden" });
        await click(b, "Реакции");
        await click(b, "Класс");
        await menu.waitFor({ state: "hidden" });
        await a
          .locator('.scoreboard .reaction-bubble img[alt="Класс"]')
          .waitFor();
        await b.locator(".scoreboard .reaction-bubble").waitFor();
        if (process.env.CAPTURE_MOBILE)
          await a.locator(".hand").screenshot({ path: ".test-hearts.png" });
        await a.locator('[data-card="Д♦"]').click();
        assert.equal(
          await a.locator("[data-card][aria-pressed=true]").count(),
          0,
        );
        let moveReads = 0;
        for (const page of [a, b])
          page.on("request", (req) => {
            if (req.method() === "GET" && req.url().includes("/api/games/"))
              moveReads++;
          });
        await put("Д♦", 1);
        assert(await a.locator('[data-card="Д♥"]').isDisabled());
        await click(a, "Вернуть последнюю");
        await a.locator('.match[data-step="2"]').waitFor();
        await put("Д♦", 3);
        await put("К♦", 4);
        for (const page of [a, b]) {
          const marker = page.getByRole("img", { name: "Козырь — Пики ♠" });
          await marker.waitFor();
          const box = await marker.boundingBox(),
            trick = await page.locator(".trick").boundingBox(),
            arena = await page.locator(".arena").boundingBox();
          assert(box && trick && arena);
          assert(
            box.y + box.height <= trick.y &&
              box.x + box.width <= arena.x + arena.width,
          );
          if (process.env.CAPTURE_MOBILE)
            await page.locator(".arena").screenshot({
              path: page === a ? ".test-trump.png" : ".test-trump-mobile.png",
            });
        }
        await click(a, "Завершить заход");
        await b.locator('.table-head [data-place="1"]').waitFor();
        assert.equal(
          await b.locator(".scoreboard .card-count").textContent(),
          "2",
        );
        const cover = (card: string, target: string) =>
          b
            .locator('[data-card="' + card + '"]:enabled')
            .dragTo(b.locator('[data-target="' + target + '"] > .face'));
        const partial = a.locator('.placed [aria-label="Т♠"]');
        await cover("Т♠", "К♦");
        await partial.waitFor();
        assert.equal(
          await a.locator(".table-head .card-count").textContent(),
          "3",
        );
        assert.equal(await a.locator(".placed").count(), 1);
        assert.equal(moveReads, 0, "Штатные ходы не требуют GET игры");
        await a.reload();
        await partial.waitFor();
        assert(moveReads > 0);
        assert.equal(
          await a.locator(".table-head .player-card").getAttribute("data-skin"),
          "classic",
        );
        await click(b, "Отменить защиту");
        await partial.waitFor({ state: "hidden" });
        await b.locator('.match[data-step="7"]').waitFor();
        await cover("Т♠", "К♦");
        await partial.waitFor();
        await b.locator('.match[data-step="8"]').waitFor();
        await cover("В♦", "Д♦");
        assert.equal(await b.locator(".placed").count(), 1);
        await cover("К♠", "Д♦");
        await a.locator('[data-motion="collect"]').waitFor();
        assert.equal(await a.locator(".trick .face").count(), 4);
        await click(a, "Прервать партию");
        await click(a, "Подтвердить");
        await click(b, "Я готов");
        await click(a, "Я готов");
        await click(a, "Начать игру");
        for (const page of [a, b]) {
          await page
            .locator('.match [data-place="1"] [data-skin="lights"]')
            .waitFor();
          assert.equal(await page.locator(".match .bulbs i").count(), 24);
        }
        await click(a, "Прервать партию");
        await click(a, "Подтвердить");
        await click(a, "Настройки игры");
        await a.getByRole("dialog").getByText("2×2", { exact: true }).click();
        await a.getByText("2×2 с шахой", { exact: false }).waitFor();
        await a.getByLabel("Таймер хода").selectOption("5");
        await click(a, "Сохранить");
        await click(a, "Добавить бота");
        await a.getByText("Бот Лис", { exact: false }).first().waitFor();
        await click(a, "Добавить бота");
        await a.getByText("Бот Филин", { exact: false }).first().waitFor();
        await click(b, "Я готов");
        await click(a, "Я готов");
        await click(a, "Начать игру");
        for (const page of [a, b]) {
          await page
            .locator('.match[data-shaha="true"] .roundline')
            .getByText("Колода · 20")
            .waitFor();
          assert.equal(await page.locator(".hand .playingcard").count(), 4);
          assert.equal(await page.locator(".match .player-panel").count(), 4);
        }
        await b.locator(".team-lead").waitFor({ timeout: 20000 });
        if (process.env.CAPTURE_MOBILE)
          await b.screenshot({ path: ".test-team.png", fullPage: true });
        await b.locator('[data-motion="collect"]').waitFor({ timeout: 40000 });
        const collected = await b.locator(".team-collect .face").count();
        assert([4, 8, 12, 16].includes(collected));
        for (const page of [a, b]) {
          await page
            .locator(".roundline")
            .getByText("Колода · " + (20 - collected), { exact: true })
            .waitFor();
          assert.equal(await page.locator(".hand .playingcard").count(), 4);
        }
        console.log("2×2 с шахой, два бота, ответы по таймеру и добор: OK");
        console.log(
          "Пары, переподключение, отмена и сбор взятки в двух профилях: OK",
        );
        return;
      }
      await click(a, "Как играть");
      await a.getByText("Пример взятки").waitFor();
      await a.keyboard.press("Escape");
      await a.getByRole("dialog").waitFor({ state: "hidden" });
      await click(a, "Создать лобби");
      await a.getByRole("dialog").getByText("1×1", { exact: true }).click();
      assert.equal(
        await a.getByLabel("Название варианта").inputValue(),
        "Козёл с шахой",
      );
      await a
        .getByLabel("Взять за основу")
        .selectOption({ label: "Дама треф" });
      await a.getByLabel("Название варианта").fill("Дуэль клуба");
      await a.getByText("Счёт и победа", { exact: false }).click();
      await a.getByLabel("Как вести счёт").selectOption("raw");
      await a.getByLabel("До скольких играть").fill("1");
      await click(a, "Сохранить вариант");
      await a.getByText("Вариант сохранён в вашем профиле").waitFor();
      await a.getByText("Перенести правила в другой профиль").click();
      const exported = a.waitForEvent("download");
      await click(a, "Скачать JSON");
      const filename = await (await exported).path();
      await a.getByLabel("Название варианта").fill("Временное имя");
      await a.getByLabel("Открыть файл").setInputFiles(filename);
      await a.getByText("Вариант открыт.", { exact: false }).waitFor();
      assert.equal(
        await a.getByLabel("Название варианта").inputValue(),
        "Дуэль клуба",
      );
      await click(a, "Создать лобби");
      await a.waitForURL("**/lobby/*");
      await login(b, new URL(a.url()).pathname, "Катя");
      await click(b, "Присоединиться");
      await b.getByText("Катя (вы)", { exact: false }).waitFor();
      await click(b, "Как играть");
      const guide = b.getByRole("dialog", { name: "Как играть в Козла" });
      await guide.getByText(/За вашим столом.*Дуэль клуба/).waitFor();
      await guide.getByText("5. Счёт и победа").scrollIntoViewIfNeeded();
      assert(await guide.evaluate((el) => el.scrollWidth <= el.clientWidth));
      await click(b, "Закрыть правила");
      await b.reload();
      await click(b, "Я готов");
      await click(a, "Я готов");
      await click(a, "Начать игру");
      await b.waitForURL("**/game/*");
      const step = async (i: number) => {
        const selector = '.match[data-step="' + i + '"]:not([data-motion])';
        await Promise.all([
          a.locator(selector).waitFor(),
          b.locator(selector).waitFor(),
        ]);
        const actor = (await a.getByText("Ваш ход", { exact: true }).count())
          ? a
          : b;
        const card = actor.locator(".playingcard:enabled").first();
        await card.waitFor();
        if (i === 0) {
          await card.click();
          await delay(250);
          assert(await actor.locator(selector).count());
        }
        if (actor === a) await card.dragTo(a.locator(".arena"));
        else {
          await card.scrollIntoViewIfNeeded();
          const start = await card.boundingBox(),
            end = await b.locator(".arena").boundingBox();
          assert(start && end);
          await touch.send("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [{ x: start.x + 18, y: start.y + 20 }],
          });
          await touch.send("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [
              { x: end.x + end.width / 2, y: end.y + end.height / 2 },
            ],
          });
          await touch.send("Input.dispatchTouchEvent", {
            type: "touchEnd",
            touchPoints: [],
          });
        }
      };
      await b.locator('[data-motion="deal"] .card-motion i').first().waitFor();
      assert.equal(await b.locator(".playingcard:enabled").count(), 0);
      await step(0);
      await b.locator('.match[data-step="1"]').waitFor();
      if (!process.argv.includes("--dev")) {
        const exit = once(server, "exit");
        server.kill();
        await exit;
        await b.getByText("Подключаемся к серверу…").waitFor();
        server = start();
        await b
          .getByText("Подключаемся к серверу…")
          .waitFor({ state: "hidden", timeout: 30000 });
        await a
          .getByText("Подключаемся к серверу…")
          .waitFor({ state: "hidden", timeout: 30000 });
      }
      await b.reload();
      await b.locator('.match[data-step="1"]').waitFor();
      if (process.env.CAPTURE_MOBILE)
        await b.screenshot({ path: ".test-mobile.png", fullPage: true });
      assert(
        await b.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await step(1);
      for (const p of [a, b]) {
        await p.locator('[data-motion="collect"] .won').waitFor();
        assert.equal(await p.locator(".trick .face").count(), 2);
        assert.equal(await p.locator(".playingcard:enabled").count(), 0);
      }
      await delay(1500);
      assert.equal(await b.locator(".trick .face").count(), 2);
      for (let i = 2; i < 36; i++) await step(i);
      await b.getByText("Победа ·", { exact: false }).waitFor();
      await click(a, "Вернуть всех в лобби");
      await b.waitForURL("**/lobby/*");
      await click(a, "Закрыть комнату");
      await click(a, "Подтвердить");
      await b.waitForURL(url + "/");
      await click(a, "Создать лобби");
      await a
        .getByLabel("Взять за основу")
        .selectOption({ label: "Дуэль клуба" });
      assert.equal(
        await a.getByLabel("Название варианта").inputValue(),
        "Дуэль клуба",
      );
      await click(a, "Создать лобби");
      await a.waitForURL("**/lobby/*");
      const code = new URL(a.url()).pathname.split("/").pop()!;
      await click(b, "Войти");
      await b.waitForURL("**/lobby/" + code);
      await click(b, "Выйти из лобби");
      await click(b, "Подтвердить");
      await b.getByLabel("Код комнаты").fill(code.toLowerCase());
      await click(b, "Присоединиться");
      await b.waitForURL("**/lobby/" + code);
      await click(a, "Настройки игры");
      await a
        .getByLabel("Взять за основу")
        .selectOption({ label: "Козёл с шахой" });
      await click(a, "Сохранить");
      await b.getByText(/Правила · Козёл с шахой/).waitFor();
      await click(b, "Я готов");
      await click(a, "Я готов");
      await click(a, "Начать игру");
      await b.waitForURL("**/game/*");
      const waitStep = async (i: number) =>
        Promise.all(
          [a, b].map((p) =>
            p
              .locator('.match[data-step="' + i + '"]:not([data-motion])')
              .waitFor(),
          ),
        );
      let playedPair = false;
      for (let i = 0; i < 42; i += 3) {
        await waitStep(i);
        const leader = (await a.locator(".bundle-controls").count()) ? a : b;
        const defender = leader === a ? b : a;
        const hand = leader.locator(".playingcard");
        const names = await hand.evaluateAll((els) =>
          els.map((el) => el.getAttribute("data-card")!),
        );
        const pair = names
          .map((c) =>
            names.filter(
              (v) => v === "6♠" || c === "6♠" || v.at(-1) === c.at(-1),
            ),
          )
          .find((group) => group.length > 1);
        const cards = pair?.includes("6♠")
          ? ["6♠", names.find((v) => v !== "6♠")!]
          : (pair?.slice(0, 2) ?? [names[0]]);
        for (const [index, c] of cards.entries()) {
          await leader
            .locator('[data-card="' + c + '"]:enabled')
            .dragTo(leader.locator(".arena"));
          await waitStep(i + index + 1);
          assert.equal(
            await defender.locator(".playingcard:enabled").count(),
            0,
          );
        }
        await click(leader, "Завершить заход");
        await waitStep(i + cards.length + 1);
        assert.equal(
          await defender.locator(".trick .face").count(),
          cards.length,
        );
        const reply = defender.locator(".playingcard");
        const submit = defender.locator(".bundle-controls .primary");
        assert.equal(await submit.count(), 0);
        await reply.first().dragTo(defender.locator(".arena"), {
          targetPosition: { x: 12, y: 12 },
        });
        assert.equal(await defender.locator(".placed").count(), 0);
        assert.equal(await reply.count(), 4);
        await reply.first().click();
        await reply.first().click();
        assert.equal(await reply.first().getAttribute("aria-pressed"), "false");
        for (let j = 0; j < cards.length; j++) await reply.nth(j + 1).click();
        const discarded = (await submit.innerText()).includes("Сбросить");
        assert(discarded);
        await submit.click();
        await defender.locator('[data-motion="collect"]').waitFor();
        await leader.locator('[data-motion="collect"]').waitFor();
        for (const p of [leader, defender]) {
          assert.equal(
            await p.locator(".trick .card-back").count(),
            discarded ? cards.length : 0,
          );
        }
        assert.equal(
          await defender.locator(".trick .face").count(),
          2 * cards.length,
        );
        if (cards.length > 1) {
          console.log("Связка и ответ", cards.length);
          await waitStep(i + cards.length + 2);
          assert.equal(
            await leader.getByLabel("Закрытая карта").count(),
            discarded ? cards.length : 0,
          );
          for (const p of [a, b])
            assert.equal(await p.locator(".playingcard").count(), 4);
          playedPair = true;
          break;
        }
      }
      assert(playedPair);
      await click(a, "Прервать партию");
      await click(a, "Подтвердить");
      await a.waitForURL("**/lobby/*");
      await click(a, "Закрыть комнату");
      await click(a, "Подтвердить");
      await b.waitForURL(url + "/");
      await click(b, "Создать лобби");
      await b.getByRole("dialog").getByText("1×1", { exact: true }).click();
      const blind = b.getByLabel("Сброс рубашкой вверх");
      assert(await blind.isChecked());
      await blind.uncheck();
      await b
        .getByLabel("Перехват четырьмя козырями", { exact: false })
        .check();
      await b.getByLabel("Таймер хода").selectOption("5");
      await click(b, "Создать лобби");
      await click(b, "Добавить бота");
      await b.getByText("Бот Лис", { exact: false }).first().waitFor();
      if (process.env.CAPTURE_MOBILE)
        await b.screenshot({ path: ".test-lobby.png", fullPage: true });
      await click(b, "Я готов");
      await click(b, "Начать игру");
      await b.locator('.match[data-step="2"]').waitFor();
      await click(b, "Прервать партию");
      await click(b, "Подтвердить");
      await click(b, "Закрыть комнату");
      await click(b, "Подтвердить");
      await b.waitForURL(url + "/");
      console.log("Два браузерных контекста: OK");
    } finally {
      await browser.close();
    }
  } finally {
    if (server.connected) {
      const exit = once(server, "exit");
      server.disconnect();
      const [code] = await exit;
      assert.equal(code, 0);
    }
    await pg?.stop();
  }
}
smoke().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { restoreSession, saveSession } from "../src/browser-session.js";
import { startMock } from "./mock-site.js";

test("session backups restore missing cookies and local storage without replacing refreshed values", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "fanqie-session-"));
  const site = await startMock();
  const browser = await chromium.launch({
    headless: true,
    channel: process.env.FANQIE_BROWSER_CHANNEL,
  });
  t.after(async () => {
    await browser.close();
    await site.close();
    await rm(dir, { recursive: true });
  });
  const file = join(dir, "author.session.json");
  const original = await browser.newContext();
  await original.addCookies([
    { name: "session", value: "author-a", url: site.origin },
  ]);
  const page = await original.newPage();
  await page.goto(site.origin + "/main/writer/book-manage");
  await page.evaluate(() => localStorage.setItem("author", "author-a"));
  await saveSession(original, file);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  await original.close();

  const restored = await browser.newContext();
  await restoreSession(restored, file);
  assert.equal((await restored.cookies())[0].value, "author-a");
  const recoveredPage = await restored.newPage();
  await recoveredPage.goto(site.origin + "/main/writer/book-manage");
  assert.equal(
    await recoveredPage.evaluate(() => localStorage.getItem("author")),
    "author-a",
  );
  await recoveredPage.evaluate(() =>
    localStorage.setItem("author", "refreshed"),
  );
  await restored.addCookies([
    { name: "session", value: "fresh-token", url: site.origin },
  ]);
  await restoreSession(restored, file);
  await recoveredPage.reload();
  assert.equal((await restored.cookies())[0].value, "fresh-token");
  assert.equal(
    await recoveredPage.evaluate(() => localStorage.getItem("author")),
    "refreshed",
  );

  const data = JSON.parse(await readFile(file, "utf8"));
  data.cookies[0].expires = Date.now() / 1000 - 60;
  await writeFile(file, JSON.stringify(data));
  const expired = await browser.newContext();
  await restoreSession(expired, file);
  assert.deepEqual(await expired.cookies(), []);
  const independent = await browser.newContext();
  await restoreSession(independent, join(dir, "other-author.session.json"));
  assert.deepEqual(await independent.cookies(), []);
});

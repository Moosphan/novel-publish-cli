import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile, readFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { getProfileContext, runProfileCommand } from "../src/profiles.js";
import * as profiles from "../src/profiles.js";
import { startMock } from "./mock-site.js";

const execute = promisify(execFile);
const novel = { id: "7288888888888888889", title: "归途" };

async function home(t) {
  const dir = await mkdtemp(join(tmpdir(), "fanqie-profiles-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("profile switches preserve all aliases during concurrent writes and share accounts across project homes and isolate origins", async (t) => {
  const dir = await home(t);
  const settings = {
    profile: join(dir, "browser"),
    accountsHome: dir,
    origin: "https://fanqienovel.com",
  };
  const initial = await getProfileContext(settings);
  assert.equal(initial.profile, settings.profile);
  const use = (name) => runProfileCommand("account use", name, initial);
  const names = ["张三", "李四", "Another", "constructor", "ToString"];
  await Promise.all(names.map(use));
  await use(names[0]);
  const saved = await getProfileContext(settings);
  assert.notEqual(saved.profile, initial.profile);
  const list = await runProfileCommand("account list", null, saved);
  assert.deepEqual(
    list.accounts.map((row) => row.name).sort(),
    ["default", ...names].sort(),
  );
  assert.equal(
    (await getProfileContext({ ...settings, origin: "http://localhost:8000" }))
      .account,
    "default",
  );
  assert.equal(
    (
      await getProfileContext({
        ...settings,
        profile: join(dir, "other", "browser"),
      })
    ).account,
    names[0],
  );
  for (const name of ["../outside", "a/b", "x\ny", ".", "__proto__"])
    await assert.rejects(use(name), /别名/);
  await use("default");
  assert.equal((await getProfileContext(settings)).profile, initial.profile);
});

test("book selection verifies ownership, handles duplicate titles and rejects a concurrent account switch", async (t) => {
  const dir = await home(t);
  const settings = {
    profile: join(dir, "browser"),
    accountsHome: dir,
    origin: "http://localhost:3001",
  };
  const config = await getProfileContext(settings);
  const duplicate = { ...novel, id: "2" };
  const attempt = (value) =>
    runProfileCommand("books use", value, config, async () => [
      novel,
      duplicate,
    ]);
  await assert.rejects(attempt("归"), /没有该作品/);
  await assert.rejects(attempt(novel.title), /同名/);
  await assert.rejects(attempt("9000"), /没有该作品/);
  await attempt(novel.id);
  assert.deepEqual((await getProfileContext(settings)).currentBook, novel);
  await assert.rejects(
    runProfileCommand("books use", novel.title, config, async () => {
      await runProfileCommand("account use", "作者二", config);
      return [novel];
    }),
    /切换账号/,
  );
  assert.equal((await getProfileContext(settings)).currentBook, null);
  await runProfileCommand("account use", "default", config);
  assert.deepEqual((await getProfileContext(settings)).currentBook, novel);
});

test("CLI selects the current account and book across invocations", async (t) => {
  const dir = await home(t);
  await mkdir(join(dir, "other-project"));
  const site = await startMock({ requireLogin: true });
  t.after(() => site.close());
  site.books.push({ book_id: novel.id, book_name: novel.title });
  const cli = async (...args) =>
    JSON.parse(
      (
        await execute(
          process.execPath,
          [
            new URL("../bin/fanqie.js", import.meta.url).pathname,
            ...args,
            "--json",
          ],
          {
            cwd: join(dir, "other-project"),
            env: {
              ...process.env,
              FANQIE_HOME: dir,
              FANQIE_ACCOUNTS_HOME: dir,
              FANQIE_TEST_ORIGIN: site.origin,
            },
          },
        )
      ).stdout,
    );
  assert.equal((await cli("account", "current")).account, "default");
  await cli("account", "use", "作者一");
  site.approveLogin();
  await cli("login", "--headless");
  assert.deepEqual(
    (await cli("books", "use", novel.title, "--headless")).currentBook,
    novel,
  );
  assert.equal(
    (await cli("books", "update", "--protagonist", "丁一")).id,
    novel.id,
  );
  assert.equal(
    (await cli("books", "update", "--protagonist", "丁一", "--book", "222")).id,
    "222",
  );
  const manuscript = join(dir, "第一章 初见.txt");
  await writeFile(manuscript, "第一章 初见\n两个人在桥头碰面。");
  const job = join(dir, "job.json");
  assert.equal((await cli("plan", manuscript, "--out", job)).book, novel.id);
  await cli("account", "use", "作者二");
  const beforeRun = site.requests;
  await assert.rejects(cli("run", job, "--headless"), /账号/);
  assert.equal(site.requests, beforeRun);
  await assert.rejects(cli("books", "use", novel.id, "--headless"), /login/);
  assert.equal((await cli("books", "current")).currentBook, null);
  await assert.rejects(cli("books", "update", "--protagonist", "丁一"));
  await cli("account", "use", "作者一");
  assert.deepEqual((await cli("books", "current")).currentBook, novel);
  assert.deepEqual((await cli("books", "list", "--headless")).books, [novel]);
  const fromAnotherProject = await execute(
    process.execPath,
    [
      new URL("../bin/fanqie.js", import.meta.url).pathname,
      "books",
      "list",
      "--headless",
      "--json",
    ],
    {
      cwd: dir,
      env: {
        ...process.env,
        FANQIE_HOME: join(dir, "unrelated-project"),
        FANQIE_ACCOUNTS_HOME: dir,
        FANQIE_TEST_ORIGIN: site.origin,
      },
    },
  );
  assert.deepEqual(JSON.parse(fromAnotherProject.stdout).books, [novel]);
  const beforeRestore = site.loginChecks;
  const context = await getProfileContext({
    profile: join(dir, "browser"),
    accountsHome: dir,
    origin: site.origin,
  });
  await rm(context.profile, { recursive: true });
  await cli("account", "rename", "作者一新名字");
  assert.deepEqual((await cli("books", "current")).currentBook, novel);
  assert.deepEqual((await cli("books", "list", "--headless")).books, [novel]);
  assert.equal(site.loginChecks, beforeRestore);
  const restored = await getProfileContext({
    profile: join(dir, "changed-project", "browser"),
    accountsHome: dir,
    origin: site.origin,
  });
  assert.equal(restored.profile, context.profile);
  assert.equal(restored.account, "作者一新名字");
  const snapshot = JSON.parse(await readFile(context.sessionFile, "utf8"));
  assert.ok(snapshot.cookies.some((c) => c.name === "session"));
});

test("renaming a logged-in alias keeps its browser, book and pinned browser channel", async (t) => {
  const dir = await home(t);
  const settings = {
    accountsHome: dir,
    profile: join(dir, "browser"),
    origin: "https://fanqienovel.com",
    channel: "chrome",
  };
  const config = await getProfileContext(settings);
  await runProfileCommand("books use", novel.id, config, async () => [novel]);
  await profiles.rememberBrowserChannel(config);
  await runProfileCommand("account rename", "流云摘星", config);
  const next = await getProfileContext({
    ...settings,
    profile: join(dir, "other-project", "browser"),
    channel: undefined,
  });
  assert.equal(next.account, "流云摘星");
  assert.equal(next.profile, config.profile);
  assert.equal(next.channel, "chrome");
  assert.deepEqual(next.currentBook, novel);
  await runProfileCommand("account use", "其他作者", next);
  const other = await getProfileContext(settings);
  assert.notEqual(other.profile, next.profile);
  await assert.rejects(
    runProfileCommand("account rename", "流云摘星", other),
    /已存在/,
  );
  await runProfileCommand("account use", "流云摘星", other);
  assert.equal((await getProfileContext(settings)).profile, config.profile);
});

test("legacy account registries retain profile paths when imported into the global registry", async (t) => {
  const dir = await home(t);
  const legacy = {
    profile: join(dir, "legacy", "browser"),
    origin: "https://fanqienovel.com",
    accountsHome: join(dir, "legacy"),
  };
  const initial = await getProfileContext(legacy);
  await runProfileCommand("account use", "旧作者", initial);
  const before = await getProfileContext(legacy);
  const global = { ...legacy, accountsHome: join(dir, "global") };
  const migrated = await getProfileContext(global);
  assert.equal(migrated.account, "旧作者");
  assert.equal(migrated.profile, before.profile);
  const again = await getProfileContext({
    ...global,
    profile: join(dir, "new-project", "browser"),
  });
  assert.equal(again.profile, before.profile);
  assert.equal(again.account, "旧作者");
});

test("a fresh project stores credentials in the global account home", async (t) => {
  const dir = await home(t);
  const config = await getProfileContext({
    accountsHome: join(dir, "global"),
    profile: join(dir, "project", "browser"),
    origin: "https://fanqienovel.com",
  });
  assert.equal(config.profile, join(dir, "global", "browser"));
});

test("reusing an old alias after rename creates a separate session", async (t) => {
  const dir = await home(t);
  const settings = {
    accountsHome: dir,
    profile: join(dir, "browser"),
    origin: "https://fanqienovel.com",
  };
  const initial = await getProfileContext(settings);
  await runProfileCommand("account use", "原名字", initial);
  const first = await getProfileContext(settings);
  await runProfileCommand("account rename", "新名字", first);
  await runProfileCommand(
    "account use",
    "原名字",
    await getProfileContext(settings),
  );
  const second = await getProfileContext(settings);
  assert.notEqual(second.profile, first.profile);
  assert.notEqual(second.sessionFile, first.sessionFile);
});

test("an unrelated project's legacy config cannot override or break the global account", async (t) => {
  const dir = await home(t);
  const settings = {
    accountsHome: join(dir, "global"),
    profile: join(dir, "global", "browser"),
    origin: "https://fanqienovel.com",
  };
  const initial = await getProfileContext(settings);
  await runProfileCommand("account use", "全局作者", initial);
  const legacyFile = join(
    dir,
    "unrelated",
    "accounts",
    initial.profileStateFile.split("/").at(-2),
    "accounts.json",
  );
  await mkdir(dirname(legacyFile), { recursive: true });
  await writeFile(legacyFile, "invalid-json");
  const next = await getProfileContext({
    ...settings,
    profile: join(dir, "unrelated", "browser"),
  });
  assert.equal(next.account, "全局作者");
});

import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { tmpdir } from "node:os";
import { startMock } from "./mock-site.js";

const execute = promisify(execFile);
function coverPng(shade) {
  return sharp({
    create: {
      width: 600,
      height: 800,
      channels: 3,
      background: { r: shade, g: shade, b: shade },
    },
  })
    .png()
    .toBuffer();
}

test("CLI workflow against a local author console, including repeat and resume", async (t) => {
  const site = await startMock({ requireLogin: true });
  const dir = await mkdtemp(join(tmpdir(), "fanqie-workflow-"));
  t.after(async () => {
    await site.close();
    await rm(dir, { recursive: true, force: true });
  });
  const env = {
    ...process.env,
    FANQIE_HOME: dir,
    FANQIE_ACCOUNTS_HOME: dir,
    FANQIE_TEST_ORIGIN: site.origin,
  };
  const cli = async (...args) =>
    JSON.parse(
      (
        await execute(process.execPath, ["bin/fanqie.js", ...args, "--json"], {
          env,
        })
      ).stdout,
    );
  const login = cli("login", "--headless");
  const approval = async () => {
    const deadline = Date.now() + 15_000;
    while (!site.loginChecks && Date.now() < deadline) await delay(50);
    assert.ok(site.loginChecks, "browser must request interactive approval");
    site.approveLogin();
  };
  const [authenticated] = await Promise.all([login, approval()]);
  assert.equal(authenticated.authenticated, true);
  assert.deepEqual(await cli("books", "list", "--headless"), { books: [] });
  await assert.rejects(
    execute(
      process.execPath,
      ["bin/fanqie.js", "books", "list", "--headless", "--json"],
      {
        env: {
          ...env,
          FANQIE_HOME: join(dir, "another-author"),
          FANQIE_ACCOUNTS_HOME: join(dir, "another-author"),
        },
      },
    ),
    /login/,
  );
  const checksAfterLogin = site.loginChecks;
  const metadataDirectory = join(dir, "书籍资料");
  await mkdir(metadataDirectory);
  const metadata = {
    title: "钟楼来信",
    contractMode: "completed",
    channel: "female",
    protagonist: "陈音",
    protagonist2: "邵平",
    synopsis: "钟楼每晚都会送来一封没有署名的信。".repeat(4),
    cover: "初版封面.png",
    readingTags: { category: "女频悬疑", theme: ["悬疑"], role: [], plot: [] },
    contentTags: { plot: ["推理"], character: [] },
  };
  const metadataPath = join(metadataDirectory, "新书.json");
  const cover = await coverPng(40);
  await writeFile(join(metadataDirectory, metadata.cover), cover);
  await writeFile(metadataPath, JSON.stringify(metadata));
  const create = ["books", "create", "--file", metadataPath];
  const beforePreview = site.requests;
  assert.equal((await cli(...create)).status, "preview");
  assert.equal(site.requests, beforePreview);
  assert.equal(site.books.length, 0);
  const created = await cli(
    "books",
    "create",
    "--title",
    metadata.title,
    "--contract-mode",
    metadata.contractMode,
    "--channel",
    metadata.channel,
    "--protagonist",
    metadata.protagonist,
    "--protagonist2",
    metadata.protagonist2,
    "--synopsis",
    metadata.synopsis,
    "--cover",
    join(metadataDirectory, metadata.cover),
    "--reading-category",
    "女频悬疑",
    "--reading-theme",
    "悬疑",
    "--content-plot",
    "推理",
    "--headless",
    "--confirm",
  );
  assert.equal(created.status, "created");
  const { book } = created;
  assert.deepEqual(book, { id: "7288888888888888889", title: metadata.title });
  const stored = site.metadata.get(book.id);
  assert.deepEqual(stored, { ...metadata, cover: cover.toString("base64") });
  const earlierBooks = Array.from({ length: 50 }, (_, i) => ({
    book_id: String(i + 1),
    book_name: "旧书" + i,
  }));
  site.books.unshift(...earlierBooks);
  const listed = (await cli("books", "list", "--headless")).books;
  assert.equal(listed.length, 51);
  assert.deepEqual(listed.at(-1), book);
  await assert.rejects(cli(...create, "--headless", "--confirm"), /同名/);
  assert.equal(site.books.length, 51);
  assert.equal(
    (await cli("login", "--headless", "--book", book.id)).book,
    book.id,
  );
  const patchPath = join(metadataDirectory, "修改.json");
  const patch = {
    protagonist2: "黎宁",
    synopsis: "钟楼里的邮差终于找到了失踪的收信人。".repeat(4),
    cover: "新版封面.png",
  };
  const nextCover = await coverPng(180);
  await writeFile(join(metadataDirectory, patch.cover), nextCover);
  await writeFile(patchPath, JSON.stringify(patch));
  const update = (id) => ["books", "update", "--book", id, "--file", patchPath];
  const beforeUpdatePreview = site.requests;
  assert.equal((await cli(...update(book.id))).status, "preview");
  assert.equal(site.requests, beforeUpdatePreview);
  await assert.rejects(
    cli(...update("9999999999"), "--headless", "--confirm"),
    /当前账号没有该作品.*9999999999/,
  );
  assert.equal(site.updateCount, 0);
  assert.deepEqual(site.metadata.get(book.id), stored);
  const updated = await cli(
    "books",
    "update",
    "--book",
    book.id,
    "--protagonist2",
    patch.protagonist2,
    "--synopsis",
    patch.synopsis,
    "--cover",
    join(metadataDirectory, patch.cover),
    "--headless",
    "--confirm",
  );
  assert.equal(updated.status, "updated");
  assert.deepEqual(updated.book, book);
  assert.equal(site.updateCount, 1);
  assert.deepEqual(site.metadata.get(book.id), {
    ...stored,
    ...patch,
    cover: nextCover.toString("base64"),
  });
  assert.deepEqual(
    (await cli("books", "list", "--headless")).books.at(-1),
    updated.book,
  );
  const source = join(dir, "chapters");
  await mkdir(source);
  const modes = ["fill", "draft", "publish", "schedule"];
  for (const [index, mode] of modes.entries()) {
    const n = String(index + 1);
    const job = join(dir, mode + ".job.json");
    const body = "钟楼敲了三下。\n她推开窗。";
    await writeFile(
      join(source, n + ".md"),
      "# 第" + n + "章 归途" + n + "\n\n" + body,
    );
    const flags = [
      "plan",
      source,
      "--book",
      book.id,
      "--out",
      job,
      "--from",
      n,
      "--mode",
      mode,
    ];
    if (["publish", "schedule"].includes(mode)) flags.push("--ai", "yes");
    if (mode === "schedule")
      flags.push("--date", "2099-08-20", "--times", "09:15");
    assert.equal((await cli(...flags)).chapters.length, 1);
    const run = await cli("run", job, "--headless", "--confirm");
    assert.equal(
      run.chapters[0].status,
      ["filled", "drafted", "submitted", "scheduled"][index],
    );
    if (mode !== "fill") {
      const record = site.records.at(-1);
      assert.equal(record.title, "归途" + n);
      assert.equal(record.body.trim(), body);
      if (mode !== "draft") assert.equal(record.ai, "yes");
      if (mode === "schedule")
        assert.equal(record.scheduledAt, "2099-08-20 09:15");
    }
    const count = site.records.length;
    assert.deepEqual(await cli("run", job, "--headless", "--confirm"), run);
    assert.deepEqual(await cli("report", job), run);
    assert.equal(site.records.length, count);
  }
  assert.equal(
    site.loginChecks,
    checksAfterLogin,
    "subsequent processes reused the saved session",
  );
  site.expireSession();
  await assert.rejects(cli("books", "list", "--headless"), /login/);
  const expired = await fetch(site.origin + "/record", {
    method: "POST",
    headers: { Cookie: "session=mock-author" },
    body: "{}",
  });
  assert.equal(expired.status, 401);
  const last = join(dir, "schedule.job.json");
  const job = JSON.parse(await readFile(last, "utf8"));
  job.chapters[0].status = "submitting"; // Simulate process loss after dispatch and before durable acknowledgement.
  await writeFile(last, JSON.stringify(job));
  await assert.rejects(cli("run", last, "--headless", "--confirm"), /resolve/);
  assert.equal(
    (await cli("resolve", last, "--chapter", "4", "--as", "done")).chapters[0]
      .status,
    "scheduled",
  );
  assert.equal(site.records.length, 3);
});

test("batch stops at a conflicting chapter and resumes without resending acknowledged work", async (t) => {
  const site = await startMock();
  const dir = await mkdtemp(join(tmpdir(), "fanqie-batch-"));
  t.after(async () => {
    await site.close();
    await rm(dir, { recursive: true, force: true });
  });
  const env = {
    ...process.env,
    FANQIE_HOME: dir,
    FANQIE_ACCOUNTS_HOME: dir,
    FANQIE_TEST_ORIGIN: site.origin,
  };
  const cli = async (...args) =>
    JSON.parse(
      (
        await execute(process.execPath, ["bin/fanqie.js", ...args, "--json"], {
          env,
        })
      ).stdout,
    );
  const job = join(dir, "batch.job.json");
  site.records.push({ number: 2, title: "其他章节", status: "已发布" });
  await cli(
    "plan",
    "examples/chapters",
    "--book",
    "123",
    "--out",
    job,
    "--mode",
    "publish",
    "--ai",
    "no",
  );
  await assert.rejects(
    cli("run", job, "--headless", "--confirm"),
    /占用|不一致/,
  );
  assert.deepEqual(
    (await cli("report", job)).chapters.map((c) => c.status),
    ["submitted", "failed"],
  );
  site.records.shift();
  await cli("run", job, "--headless", "--confirm");
  assert.deepEqual(
    site.records.map((r) => Number(r.number)),
    [1, 2],
  );
  assert.ok(site.records.every((r) => r.ai === "no"));
});

test("missing acknowledgement leaves an uncertain task and blocks automatic resend", async (t) => {
  const site = await startMock({ hideCommitted: true });
  const dir = await mkdtemp(join(tmpdir(), "fanqie-uncertain-"));
  t.after(async () => {
    await site.close();
    await rm(dir, { recursive: true, force: true });
  });
  const env = {
    ...process.env,
    FANQIE_HOME: dir,
    FANQIE_ACCOUNTS_HOME: dir,
    FANQIE_TEST_ORIGIN: site.origin,
  };
  const cli = async (...args) =>
    JSON.parse(
      (
        await execute(process.execPath, ["bin/fanqie.js", ...args, "--json"], {
          env,
        })
      ).stdout,
    );
  const job = join(dir, "uncertain.job.json");
  await cli(
    "plan",
    "examples/chapters",
    "--book",
    "123",
    "--out",
    job,
    "--mode",
    "publish",
    "--ai",
    "yes",
  );
  await assert.rejects(cli("run", job, "--headless", "--confirm"), /uncertain/);
  assert.deepEqual(
    (await cli("report", job)).chapters.map((c) => c.status),
    ["uncertain", "pending"],
  );
  await assert.rejects(cli("run", job, "--headless", "--confirm"), /resolve/);
  assert.equal(site.records.length, 1);
  assert.equal(
    (await cli("resolve", job, "--chapter", "1", "--as", "retry")).chapters[0]
      .status,
    "pending",
  );
});

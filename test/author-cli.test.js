import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { promisify } from "node:util";
import { startMock } from "./mock-site.js";

const run = promisify(execFile);
const book = "7222222222222222222";
const draftId = "7333333333333333333";
const scheduleDate = "2099-01-01";

async function sandbox(t, origin) {
  const dir = await mkdtemp(join(tmpdir(), "fanqie-author-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = {
    ...process.env,
    FANQIE_HOME: dir,
    FANQIE_ACCOUNTS_HOME: dir,
    FANQIE_TEST_ORIGIN: origin,
  };
  const cli = async (...args) => {
    const { stdout } = await run(
      process.execPath,
      ["bin/fanqie.js", ...args, "--json"],
      { env, timeout: 45000 },
    );
    return JSON.parse(stdout);
  };
  return { cli, dir };
}

async function chapterSite(t) {
  const volume = { volume_id: "88", volume_name: "卷一", item_count: 1 };
  const history = [];
  const draft = {
    title: "第2章 船票",
    content: "<p>原稿。</p><p></p>",
    item_id: draftId,
    book_id: book,
    volume_id: volume.volume_id,
    volume_data: [volume],
    latest_version: "1",
    publish_status: 0,
    timer_status: 0,
  };
  const scheduled = {
    item_id: "11",
    title: "第1章 风起",
    display_status: 10,
    timer_time: String(Date.parse(scheduleDate + "T00:00:00Z") / 1000),
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const send = (data) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ code: 0, data }));
    };
    if (url.pathname === "/main/writer/chapter-manage/" + book) {
      res.setHeader("content-type", "text/html");
      return res.end("<title>章节管理</title>");
    }
    if (
      url.pathname === "/api/author/article/cover_article/v0/" &&
      req.method === "POST"
    ) {
      const fields = Object.fromEntries(new URLSearchParams(await text(req)));
      history.push(fields);
      if (
        fields.item_id !== draftId ||
        fields.book_id !== book ||
        fields.item_version !== draft.latest_version
      ) {
        res.statusCode = 409;
        return res.end();
      }
      draft.content = fields.content;
      draft.title = fields.title;
      draft.latest_version = String(Number(draft.latest_version) + 1);
      return send({ item_id: draftId, latest_version: draft.latest_version });
    }
    if (req.method === "GET" && url.searchParams.get("book_id") === book) {
      switch (url.pathname) {
        case "/api/author/volume/volume_list/v1":
          return send({ volume_list: [volume] });
        case "/api/author/chapter/chapter_list/v1":
          return send({ item_list: [scheduled], total_count: 1 });
        case "/api/author/chapter/draft_list/v1":
          return send({
            draft_list: [
              {
                item_id: draftId,
                title: draft.title,
                volume_id: volume.volume_id,
              },
            ],
            total_count: 1,
          });
        case "/api/author/edit_article/v0/":
          if (url.searchParams.get("item_id") === draftId) return send(draft);
      }
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  return { origin: "http://127.0.0.1:" + server.address().port, history };
}

test("CLI lists, compares and schedules chapters, and confirms an existing draft update", async (t) => {
  const { origin, history } = await chapterSite(t);
  const { cli, dir } = await sandbox(t, origin);
  const target = ["--book", book, "--headless"];
  const manuscript = join(dir, "chapters");
  await mkdir(manuscript);
  const first = join(manuscript, "第1章 风起.md");
  const second = join(manuscript, "第2章 船票.md");
  await writeFile(first, "第1章 风起\n风吹过山岗。");
  await writeFile(second, "第2章 船票\n他们踏上了船。");
  const filtered = await cli(
    "chapters",
    "list",
    ...target,
    "--status",
    "draft",
  );
  assert.deepEqual(
    filtered.chapters.map((c) => [c.id, c.title, c.status]),
    [[draftId, "船票", "draft"]],
  );
  assert.equal(filtered.book, book);
  const diff = () => cli("chapters", "diff", manuscript, ...target);
  assert.deepEqual(
    (await diff()).chapters.map((c) => c.result),
    ["bodyUnavailable", "contentChanged"],
  );

  const job = join(dir, "schedule.json");
  await cli(
    "plan",
    first,
    "--out",
    job,
    "--book",
    book,
    "--mode",
    "schedule",
    "--ai",
    "no",
    "--date",
    scheduleDate,
    "--times",
    "08:00",
  );
  const calendar = await cli(
    "schedule",
    "list",
    ...target,
    "--from",
    scheduleDate,
    "--days",
    "2",
    "--job",
    job,
  );
  assert.equal(calendar.days[0].entries.length, 1);
  assert.equal(calendar.days[0].entries[0].source, "both");
  assert.equal(
    calendar.days[0].entries[0].scheduledAt,
    scheduleDate + " 08:00",
  );
  assert.equal(calendar.days[1].gap, true);

  const edit = [
    "drafts",
    "update",
    ...target,
    "--chapter",
    "2",
    "--from-file",
    second,
  ];
  const preview = await cli(...edit);
  assert.equal(preview.id, draftId);
  assert.equal(preview.status, "preview");
  assert.equal(preview.before.body, "原稿。");
  assert.equal(preview.after.body, "他们踏上了船。");
  assert.equal(history.length, 0);
  assert.equal((await cli(...edit, "--confirm")).status, "updated");
  assert.equal((await diff()).chapters[1].result, "same");
  assert.equal((await cli(...edit, "--confirm")).status, "unchanged");
  assert.equal(history.length, 1);
  assert.equal(history[0].item_id, draftId);
});

test("CLI supports offline and live catalog queries by category and code", async (t) => {
  const site = await startMock();
  t.after(() => site.close());
  const { cli } = await sandbox(t, site.origin);
  const query = [
    "books",
    "options",
    "--channel",
    "female",
    "--category",
    "女频悬疑",
    "--search",
    "fr-category-001",
  ];
  const requests = site.requests;
  const offline = await cli(...query, "--offline");
  assert.equal(offline.source, "offline");
  assert.equal(offline.activities, null);
  assert.equal(site.requests, requests);
  const live = await cli(...query, "--headless");
  assert.equal(live.source, "live");
  assert.ok(site.requests > requests);
  for (const result of [offline, live]) {
    assert.equal(result.category, "fr-category-001");
    assert.deepEqual(result.readingTags.category, [
      { code: "fr-category-001", name: "女频悬疑" },
    ]);
    assert.equal(Object.values(result.contentTags).flat().length, 0);
  }
});

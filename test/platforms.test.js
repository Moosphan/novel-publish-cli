import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { createRegistry } from "../src/core/platforms.js";
import { runCli } from "../src/core/cli.js";
import { newJob } from "../src/platforms/fanqie/jobs.js";
import { plan, createJob } from "../src/platforms/qidian/jobs.js";

const exec = promisify(execFile);

test("an unrelated content adapter can register and execute without core changes", async t => {
  const calls = [];
  const output = [];
  const adapter = {
    id: "notes", name: "协作文章", capabilities: ["articles.publish"],
    matchesJob: job => job.kind === "article",
    run: async argv => { calls.push(argv); return { preview: true }; },
  };
  const registry = createRegistry([adapter]);
  t.mock.method(console, "log", value => output.push(value));
  await runCli(["--platform", "notes", "articles", "publish", "--file", "article.md"], { registry });
  assert.deepEqual(calls, [["articles", "publish", "--file", "article.md"]]);
  assert.equal(JSON.parse(output[0]).preview, true);
  assert.equal(registry.forJob({ kind: "article" }).id, "notes");
  assert.throws(() => createRegistry([adapter, adapter]), /重复/);
  assert.throws(() => registry.get("qidian"), /未知平台/);
  assert.throws(() => registry.forJob({ kind: "article", platform: "fanqie" }), /平台标记/);
});

test("legacy task formats route to their original adapters and reject cross-platform writes", async t => {
  const dir = await mkdtemp(join(tmpdir(), "novel-publish-cli-routing-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = { ...process.env, FANQIE_HOME: dir, FANQIE_ACCOUNTS_HOME: dir, QIDIAN_HOME: join(dir, "qidian") };
  const run = (...args) => exec(process.execPath, ["bin/novel.js", ...args], { env });
  const fpath = join(dir, "fanqie.json");
  const qpath = join(dir, "qidian.json");
  const ch = { number: 1, title: "回家", body: "晚风轻拂。", scheduledAt: null, status: "pending" };
  await newJob(fpath, { book: "123", mode: "draft", ai: null, origin: "https://fanqienovel.com" }, [ch]);
  const qjob = await plan("examples/chapters/001.md", { book: "456", volume: "789", mode: "draft" });
  await createJob(qpath, qjob);
  assert.equal(JSON.parse((await run("report", fpath, "--json")).stdout).book, "123");
  assert.equal(JSON.parse((await run("report", qpath)).stdout).volume, "789");
  const before = await readFile(qpath, "utf8");
  await assert.rejects(run("--platform", "fanqie", "run", qpath, "--confirm"), /任务属于 qidian/);
  await assert.rejects(exec(process.execPath, ["bin/qidian.js", "run", fpath, "--confirm"], { env }), /任务属于 fanqie/);
  assert.equal(await readFile(qpath, "utf8"), before);
  const qpreview = JSON.parse((await run("run", qpath)).stdout);
  assert.equal(qpreview.chapters[0].state, "pending");
  await writeFile(qpath, JSON.stringify({ ...qjob, platform: "fanqie" }));
  await assert.rejects(run("report", qpath), /平台标记/);
});

test("unified CLI exposes platform-specific help, previews and package version", async () => {
  const cli = (...args) => exec(process.execPath, ["bin/novel.js", ...args]);
  const listed = JSON.parse((await cli("platforms", "--json")).stdout);
  assert.deepEqual(listed.platforms.map(p => p.id), ["fanqie", "qidian"]);
  assert.match((await cli("--platform=qidian", "--help")).stdout, /draft-id/);
  const preview = JSON.parse((await cli("--platform", "qidian", "books", "create", "--file", "examples/qidian/book.json")).stdout);
  assert.equal(preview.preview, true);
  const example = JSON.parse((await cli("--platform", "fanqie", "books", "create", "--example")).stdout);
  assert.equal(typeof example.title, "string");
  const { version } = JSON.parse(await readFile("package.json", "utf8"));
  assert.equal((await cli("--version")).stdout.trim(), version);
  await assert.rejects(cli("--platform", "missing", "books", "list"), /未知平台/);
});

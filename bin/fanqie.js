#!/usr/bin/env node
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { homedir } from "node:os";
import { resolve, join } from "node:path";
import {
  authorCommandSpecs,
  runAuthorCommand,
} from "../src/author-commands.js";
import {
  profileCommandSpecs,
  getProfileContext,
  runProfileCommand,
  formatProfileResult,
} from "../src/profiles.js";
import { importChapters, scheduleTimes } from "../src/manuscript.js";
import { groupedTagFlags, loadBookSpec } from "../src/book-spec.js";
import {
  newJob,
  loadJob,
  runJob,
  resolveChapter,
  summary,
  modes,
  withBrowser,
} from "../src/jobs.js";

const directCreate =
  "fanqie-publish-cli books create --title 钟楼来信 --contract-mode completed";
const directUpdate =
  "fanqie-publish-cli books update --book 123 --protagonist2 林舟";
const bookFieldHelp = [
  "  --channel male|female  --protagonist 主角  --protagonist2 第二主角",
  "  --synopsis 简介  --cover 图片路径  --activity 活动代号",
  "  --reading-category 主分类代号  --reading-theme 主题代号  --reading-role 角色代号  --reading-plot 情节代号",
  "  --content-plot 情节  --content-emotion 情感  --content-character 人设  --content-worldview 世界观",
  "  用 books options --channel female --offline 查询代号，如 --reading-category fr-category-001。多个代号用逗号分隔或重复传分组参数。",
];
const help = [
  "fanqie-publish-cli · 番茄作家作品管理与章节发布",
  "  account use 本地别名 | account rename 新别名 | account list | account current",
  "  login [--book ID] [--json]",
  "  books use 书号或完整书名 | books current",
  "  books options --channel male|female [--category 代号] [--search 关键字] [--offline] [--json]",
  "  chapters list [--book ID] [--status draft|review|published|scheduled|rejected|unknown]",
  "  chapters diff INPUT [--book ID]",
  "  drafts update --chapter N --from-file FILE [--book ID] [--confirm]",
  "  schedule list [--book ID] [--from YYYY-MM-DD] [--days 14] [--job JOB]",
  "已选默认作品时可省略上述命令及 plan、books update 的 --book。在线查询支持 --headless、--json。",
  "  books list [--headless] [--json]",
  "  books create --title 书名 --contract-mode serial|completed （也可从 --file book.json 读取字段）",
  ...bookFieldHelp,
  "  books update --book ID [--file patch.json] [--cover 封面] [--synopsis 简介]",
  "       [--protagonist 主角] [--protagonist2 第二主角]，支持上述阅读及内容分组参数。",
  "  books create / update 默认本地预览，可加 --confirm、--headless、--json。",
  "  plan INPUT --book ID --out JOB [--mode fill|draft|publish|schedule] [--ai yes|no]",
  "       [--from N --to N] [--date YYYY-MM-DD --times HH:mm,HH:mm] [--json]",
  "  run JOB [--confirm] [--headless] [--json]",
  "  report JOB [--format table|json|csv] [--json]",
  "  resolve JOB --chapter N --as done|retry [--json]",
  "login 登录账号。作品资料文件示例见 examples/book.json。",
  "  books create --example / books update --example   输出可编辑的 JSON 模板",
  "  help catalog   离线查看全部分类、标签的中文名称与代号对照表",
  "  help json   查看输入字段、任务文件和各命令的 JSON 返回示例",
  "plan 在本地生成含正文的计划，默认 fill。时间按北京时间。run 可恢复同一任务。",
  "FANQIE_ACCOUNTS_HOME 设置全局账号目录；FANQIE_HOME 兼容旧目录迁移；FANQIE_BROWSER_CHANNEL 可设 chrome 或 msedge。",
].join("\n");
const editableFields = ["cover", "synopsis", "protagonist", "protagonist2"];
const bookExamples = {
  "books create": "book.json",
  "books update": "patch.json",
};
async function readExample(cmd) {
  return readFile(
    new URL("../examples/" + bookExamples[cmd], import.meta.url),
    "utf8",
  );
}
const writeOptions = ["file", "confirm", "headless", "json"];
const specs = {
  ...authorCommandSpecs,
  ...profileCommandSpecs,
  plan: ["book", "out", "mode", "ai", "from", "to", "date", "times", "json"],
  login: ["book", "json", "headless"],
  "books list": ["json", "headless"],
  "books create": [
    "title",
    "activity",
    "contract-mode",
    "channel",
    "reading-tags",
    "content-tags",
    ...Object.keys(groupedTagFlags),
    ...editableFields,
    ...writeOptions,
  ],
  "books update": [
    "book",
    "reading-tags",
    "content-tags",
    ...Object.keys(groupedTagFlags),
    ...editableFields,
    ...writeOptions,
  ],
  run: ["confirm", "headless", "json"],
  report: ["format", "json"],
  resolve: ["chapter", "as", "json"],
};

function settings(headless) {
  let origin = "https://fanqienovel.com";
  let subdir = "browser";
  if (process.env.FANQIE_TEST_ORIGIN) {
    const test = new URL(process.env.FANQIE_TEST_ORIGIN);
    if (
      test.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(test.hostname) ||
      !test.port
    ) {
      throw Error("测试后台必须为本机 HTTP 端口");
    }
    origin = test.origin;
    subdir = "test-browser-" + test.port;
  }
  return {
    origin,
    accountsHome: resolve(
      process.env.FANQIE_ACCOUNTS_HOME ||
        join(homedir(), ".fanqie-publish-cli"),
    ),
    profile: resolve(
      process.env.FANQIE_HOME || join(homedir(), ".fanqie-publish-cli"),
      subdir,
    ),
    channel: process.env.FANQIE_BROWSER_CHANNEL || undefined,
    headless: !!headless,
  };
}

function positive(value, label) {
  const number = Number(value);
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(number))
    throw Error(label + " 需为正整数");
  return number;
}

function printJob(job, format) {
  const result = summary(job);
  if (format === "json") console.log(JSON.stringify(result));
  else if (format === "csv") {
    const keys = ["number", "title", "status", "scheduledAt", "evidence"];
    console.log(keys.join(","));
    for (const row of result.chapters)
      console.log(
        keys
          .map((k) => {
            const value = String(row[k] ?? "").replace(
              /^[=+\-@\t\r]/,
              (m) => "'" + m,
            );
            return '"' + value.replaceAll('"', '""') + '"';
          })
          .join(","),
      );
  } else if (format === "table") console.table(result.chapters);
  else throw Error("未知输出格式");
}

function printBookSpec(spec) {
  const labels = {
    title: "书名",
    activity: "征文活动",
    contractMode: "签约模式",
    channel: "目标读者",
    cover: "封面",
    protagonist: "第一主角",
    protagonist2: "第二主角",
    synopsis: "简介",
    readingTags: "阅读标签",
    contentTags: "内容标签",
    category: "主分类",
    theme: "主题",
    role: "角色",
    plot: "情节",
    emotion: "情感",
    character: "人设",
    worldview: "世界观",
  };
  for (const [key, value] of Object.entries(spec)) {
    let display = value;
    if (key === "contractMode")
      display = value === "serial" ? "连载签约" : "完本签约";
    else if (key === "channel") display = value === "male" ? "男频" : "女频";
    else if (Array.isArray(value)) display = value.join("、");
    else if (typeof value === "object")
      display = Object.entries(value)
        .map(
          ([k, v]) => labels[k] + " " + (Array.isArray(v) ? v.join("、") : v),
        )
        .join(" / ");
    console.log(labels[key] + "　" + display);
  }
}

async function main() {
  const [group, ...args] = process.argv.slice(2);
  const cmd =
    ["books", "account", "chapters", "drafts", "schedule"].includes(group) &&
    args.length &&
    !args[0].startsWith("-")
      ? group + " " + args.shift()
      : group;
  if (cmd === "--version" || cmd === "-V")
    return console.log(
      createRequire(import.meta.url)("../package.json").version,
    );
  if (
    cmd === "help" &&
    args.length === 1 &&
    ["json", "catalog"].includes(args[0])
  ) {
    process.stdout.write(
      await readFile(new URL(`../docs/${args[0]}.md`, import.meta.url), "utf8"),
    );
    return;
  }
  if (Object.hasOwn(bookExamples, cmd)) {
    if (args.includes("--example")) {
      if (args.length !== 1)
        throw Error("--example 单独使用，只输出 JSON 模板");
      process.stdout.write(await readExample(cmd));
      return;
    }
    if (args.includes("--help") || args.includes("-h")) {
      const creating = cmd === "books create";
      const call = "fanqie-publish-cli " + cmd;
      const file = bookExamples[cmd];
      console.log(
        [
          creating ? directCreate : directUpdate,
          ...(creating
            ? bookFieldHelp
            : [
                "  可更新封面、简介、主角、阅读与内容标签。用 books options 查询代号。",
              ]),
          "完整分类与标签代号对照表：fanqie-publish-cli help catalog",
          "直接传字段可离线预览，加 --confirm 后提交。也可从文件读取：",
          call +
            (creating ? "" : " --book ID") +
            " --file " +
            file +
            " [--confirm] [--headless] [--json]",
          creating
            ? "必填 title（书名）、contractMode（serial 或 completed）。"
            : "从 cover、protagonist、protagonist2、synopsis、readingTags、contentTags 中至少填写一项。",
          "保存示例：" + call + " --example > " + file,
          "文件内容：",
          (await readExample(cmd)).trimEnd(),
          "预览：" +
            call +
            (creating ? "" : " --book 123") +
            " --file " +
            file +
            " --json",
          "核对后加 --confirm 提交。完整字段与返回示例见 fanqie-publish-cli help json。",
        ].join("\n"),
      );
      return;
    }
  }
  if (
    !cmd ||
    [
      "--help",
      "-h",
      "help",
      "books",
      "account",
      "chapters",
      "drafts",
      "schedule",
    ].includes(cmd) ||
    args.includes("--help") ||
    args.includes("-h")
  )
    return console.log(help);
  if (!Object.hasOwn(specs, cmd)) throw Error("未知命令：" + cmd);
  const options = Object.fromEntries(
    specs[cmd].map((k) => [
      k,
      {
        multiple: Object.hasOwn(groupedTagFlags, k),
        type: ["json", "confirm", "headless", "offline"].includes(k)
          ? "boolean"
          : "string",
      },
    ]),
  );
  const { values: v, positionals } = parseArgs({
    args,
    options,
    allowPositionals: true,
  });
  const takesArgument = [
    "account use",
    "account rename",
    "books use",
    "chapters diff",
    "plan",
    "run",
    "report",
    "resolve",
  ].includes(cmd);
  if (positionals.length !== (takesArgument ? 1 : 0))
    throw Error("参数数量错误，见 --help");
  const config = await getProfileContext(settings(v.headless));
  const needsBook = [
    "plan",
    "books update",
    "chapters list",
    "chapters diff",
    "drafts update",
    "schedule list",
  ].includes(cmd);
  if (needsBook) v.book ??= config.currentBook?.id;
  if ((needsBook || v.book !== undefined) && !/^[1-9]\d*$/.test(v.book ?? ""))
    throw Error("请用 --book 指定数字作品 ID，或先运行 books use 选择默认作品");
  const path = positionals[0];
  if (Object.hasOwn(profileCommandSpecs, cmd)) {
    const result = await runProfileCommand(cmd, path, config, () =>
      withBrowser(config, (b) => b.listBooks()),
    );
    console.log(
      v.json ? JSON.stringify(result) : formatProfileResult(cmd, result),
    );
    return;
  }
  if (!v.json && (needsBook || ["books create", "login"].includes(cmd))) {
    const selected = config.currentBook;
    const description = v.book
      ? " · 作品 " +
        (selected?.id === v.book ? selected.title + " " : "") +
        v.book
      : "";
    console.error("本地账号别名 " + config.account + description);
  }
  if (Object.hasOwn(authorCommandSpecs, cmd))
    return runAuthorCommand(cmd, v, path, config);
  let job;
  if (cmd === "login") {
    if (!v.headless && !v.json)
      console.error("请在浏览器完成登录，验证成功后窗口会自动关闭。");
    await withBrowser(config, (b) => b.login(v.book));
    console.log(
      v.json
        ? JSON.stringify({ authenticated: true, book: v.book })
        : v.book
          ? "已登录目标作品后台"
          : "已登录作家账号，可运行 books list 查看作品",
    );
    return;
  }
  if (cmd === "books list") {
    const books = await withBrowser(config, (b) => b.listBooks());
    if (v.json) console.log(JSON.stringify({ books }));
    else if (books.length)
      console.table(
        books.map(({ id, title }) => ({ 作品ID: id, 书名: title })),
      );
    else console.log("当前账号暂无长篇作品，可运行 books create 建书。");
    return;
  }
  if (cmd === "books create" || cmd === "books update") {
    const { book: id, confirm, json, headless, ...input } = v;
    const creating = cmd === "books create";
    const spec = await loadBookSpec(input, creating ? "create" : "update");
    if (!confirm) {
      if (json)
        console.log(
          JSON.stringify({ status: "preview", ...(id && { id }), book: spec }),
        );
      else {
        console.log(creating ? "建书预览" : "作品资料补录预览 · " + id);
        printBookSpec(spec);
        console.log("核对后可在同一命令末尾加 --confirm 提交。");
      }
      return;
    }
    const book = await withBrowser(config, (b) =>
      creating ? b.createBook(spec) : b.updateBook(id, spec),
    );
    const status = creating ? "created" : "updated";
    if (json) console.log(JSON.stringify({ status, book }));
    else
      console.log(
        (creating ? "已创建" : "已更新") +
          "《" +
          book.title +
          "》，作品 ID 为 " +
          book.id,
      );
    return;
  }
  if (cmd === "plan") {
    if (!v.out) throw Error("需要 --out 指定新任务文件");
    const mode = v.mode ?? "fill";
    if (!modes.includes(mode)) throw Error("--mode 无效");
    if (v.ai !== undefined && !["yes", "no"].includes(v.ai))
      throw Error("--ai 需为 yes 或 no");
    if (["publish", "schedule"].includes(mode) && !v.ai)
      throw Error("发布计划需要按实际情况指定 --ai yes 或 no");
    if (mode !== "schedule" && (v.date || v.times))
      throw Error("仅 schedule 模式支持排期参数");
    const from = v.from ? positive(v.from, "--from") : 1;
    const to = v.to ? positive(v.to, "--to") : Infinity;
    const chapters = (await importChapters(path)).filter(
      (c) => c.number >= from && c.number <= to,
    );
    if (!chapters.length) throw Error("选定范围内没有章节");
    const times =
      mode === "schedule"
        ? scheduleTimes(chapters.length, v.date, v.times)
        : [];
    job = await newJob(
      v.out,
      {
        book: v.book,
        mode,
        ai: v.ai ?? null,
        origin: config.origin,
        profile: resolve(config.profile),
      },
      chapters.map((c, i) => ({
        ...c,
        scheduledAt: times[i] ?? null,
        status: "pending",
        evidence: "",
      })),
    );
  } else if (cmd === "run")
    job = await runJob(resolve(path), config, v.confirm, (msg) =>
      console.error(msg),
    );
  else if (cmd === "resolve")
    job = await resolveChapter(
      resolve(path),
      positive(v.chapter, "--chapter"),
      v.as,
    );
  else job = await loadJob(path);
  printJob(job, v.json ? "json" : v.format || "table");
}

main().catch((error) => {
  const message =
    error.code === "ELOCKED" ? "任务或浏览器目录正在使用" : error.message;
  if (process.argv.includes("--json"))
    console.error(JSON.stringify({ error: message }));
  else console.error("错误：" + message);
  process.exitCode = 1;
});

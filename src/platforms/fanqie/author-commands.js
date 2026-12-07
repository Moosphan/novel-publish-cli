import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { importChapters } from "../../core/manuscript.js";
import { loadJob, withBrowser } from "./jobs.js";
import { chapterDiff, scheduleCalendar } from "../../core/chapter-tools.js";

export const authorCommandSpecs = {
  "books options": [
    "channel",
    "offline",
    "category",
    "search",
    "headless",
    "json",
  ],
  "chapters list": ["book", "status", "headless", "json"],
  "chapters diff": ["book", "headless", "json"],
  "schedule list": ["book", "from", "days", "job", "headless", "json"],
  "drafts update": [
    "book",
    "chapter",
    "from-file",
    "confirm",
    "headless",
    "json",
  ],
};
const labels = {
  same: "正文一致",
  contentChanged: "正文不同",
  bodyUnavailable: "正文未核对",
  numberUnverified: "同名，章号待核",
  titleConflict: "标题冲突",
  ambiguous: "多个线上候选",
  localOnly: "仅本地",
  remoteOnly: "仅后台",
};
function output(json, value, print) {
  if (json) console.log(JSON.stringify(value));
  else print();
}

export async function runAuthorCommand(cmd, v, input, config) {
  const browse = (fn) => withBrowser(config, fn);
  if (cmd === "books options") {
    if (!["male", "female"].includes(v.channel))
      throw Error("--channel 需为 male 或 female");
    const { offlineOptions } = await import("./catalog.js");
    const raw = v.offline
      ? await offlineOptions(v.channel, { category: v.category })
      : await browse((b) => b.bookOptions(v.channel, { category: v.category }));
    const matches = (option) =>
      !v.search ||
      [option.name, option.code].some((s) => s?.includes(v.search));
    function filteredGroups(groups) {
      return Object.fromEntries(
        Object.entries(groups).map(([key, options]) => [
          key,
          options.filter(matches),
        ]),
      );
    }
    const data = {
      ...raw,
      readingTags: filteredGroups(raw.readingTags),
      contentTags: filteredGroups(raw.contentTags),
      contractModes: raw.contractModes?.filter(matches) ?? null,
      activities: raw.activities?.filter(matches) ?? null,
    };
    output(v.json, data, () => {
      console.log(
        v.offline ? "离线字典 · 账号实际可用项请在线查询" : "作家后台可选项",
      );
      const rows = [];
      for (const [group, items] of Object.entries({
        contractMode: data.contractModes,
        activity: data.activities,
      })) {
        for (const { code, name } of items || [])
          rows.push({ group, code, name });
        if (items === null) console.log(group + " · 当前来源未提供可验证选项");
      }
      for (const group of ["readingTags", "contentTags"]) {
        for (const [field, items] of Object.entries(data[group])) {
          for (const { code, name } of items)
            rows.push({ group: group + "." + field, code, name });
        }
      }
      console.table(rows);
    });
    return;
  }
  const { book } = v;
  if (cmd === "chapters list") {
    if (
      v.status &&
      ![
        "draft",
        "review",
        "published",
        "scheduled",
        "rejected",
        "unknown",
      ].includes(v.status)
    )
      throw Error(
        "--status 可选 draft/review/published/scheduled/rejected/unknown",
      );
    const rows = await browse((b) => b.listChapters(book));
    const chapters = rows
      .filter((c) => !v.status || c.status === v.status)
      .map(({ body, ...c }) => c);
    output(v.json, { book, chapters }, () => console.table(chapters));
    return;
  }
  if (cmd === "chapters diff") {
    const local = await importChapters(input);
    const online = await browse((b) =>
      b.listChapters(book, { bodyFor: local }),
    );
    const chapters = chapterDiff(local, online);
    output(v.json, { book, chapters }, () =>
      console.table(
        chapters.map((c) => ({
          章号: c.number,
          本地或线上标题: c.title,
          结果: labels[c.result],
          后台候选:
            c.candidates?.map((r) => r.id).join("、") ?? c.online?.title ?? "",
        })),
      ),
    );
    return;
  }
  if (cmd === "schedule list") {
    const job = v.job ? await loadJob(v.job) : null;
    if (
      job &&
      (job.book !== book ||
        job.mode !== "schedule" ||
        job.origin !== config.origin ||
        (job.profile && job.profile !== resolve(config.profile)))
    )
      throw Error("--job 必须是同一后台、账号目录和作品的定时任务");
    const range = {
      from: v.from,
      days: v.days === undefined ? 14 : Number(v.days),
    };
    // Validate range before opening a browser.
    scheduleCalendar([], [], range);
    const online = await browse((b) => b.listChapters(book));
    const calendar = scheduleCalendar(online, job?.chapters ?? [], range);
    output(v.json, { book, ...calendar }, () => {
      const sources = { online: "后台", plan: "计划", both: "后台+计划" };
      for (const day of calendar.days) {
        console.log(
          day.date +
            "　" +
            (day.gap
              ? "无已知排期"
              : day.entries
                  .map(
                    (e) =>
                      e.scheduledAt.slice(11) +
                      " " +
                      e.title +
                      "（" +
                      sources[e.source] +
                      "）",
                  )
                  .join("、")) +
            (day.conflicts.length
              ? "　同一时段冲突 " + day.conflicts.join("、")
              : ""),
        );
      }
      if (calendar.unknownTimes.length)
        console.log(
          "另有 " +
            calendar.unknownTimes.length +
            " 条后台排期未提供可核对的时间。",
        );
    });
    return;
  }
  const number = Number(v.chapter);
  if (!Number.isSafeInteger(number) || !/^[1-9]\d*$/.test(v.chapter ?? ""))
    throw Error("--chapter 需要一个有效章号");
  const path = v["from-file"];
  if (!path || !/\.(md|txt)$/i.test(path) || !(await stat(path)).isFile())
    throw Error("--from-file 需要一个 Markdown 或 TXT 章节文件");
  const [chapter] = await importChapters(path);
  if (chapter.number !== number) throw Error("稿件章号与 --chapter 不符");
  const result = await browse((b) =>
    b.updateDraft(book, chapter, { confirm: !!v.confirm }),
  );
  output(v.json, { book, ...result }, () => {
    console.log(
      "第 " + number + " 章 · 草稿 " + result.id + " · " + result.status,
    );
    console.log("后台版本　" + result.before.title + "\n" + result.before.body);
    console.log("本地版本　" + result.after.title + "\n" + result.after.body);
    if (!v.confirm) console.log("核对后用相同参数加 --confirm 保存。");
  });
}

import { randomUUID, createHash } from "node:crypto";
import {
  link,
  rename,
  unlink,
  writeFile,
  readFile,
  mkdir,
} from "node:fs/promises";
import { resolve } from "node:path";
import lockfile from "proper-lockfile";
import { rememberBrowserChannel } from "./profiles.js";

const done = new Set([
  "filled",
  "drafted",
  "submitted",
  "scheduled",
  "skipped",
]);
const statuses = new Set([
  ...done,
  "pending",
  "failed",
  "submitting",
  "uncertain",
]);
export const modes = ["fill", "draft", "publish", "schedule"];

function fingerprint(job) {
  const data = [
    job.book,
    job.mode,
    job.ai,
    job.origin,
    job.chapters.map((c) => [c.number, c.title, c.body, c.scheduledAt]),
  ];
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

export async function saveJob(path, job, create = false) {
  const tmp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(tmp, JSON.stringify(job, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    if (create) await link(tmp, path);
    else await rename(tmp, path);
  } finally {
    await unlink(tmp).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
  }
}

export async function newJob(path, options, chapters) {
  const job = {
    version: 1,
    ...options,
    createdAt: new Date().toISOString(),
    chapters,
  };
  job.fingerprint = fingerprint(job);
  await saveJob(path, job, true);
  return job;
}

export async function loadJob(path) {
  const job = JSON.parse(await readFile(path, "utf8"));
  if (
    job.version !== 1 ||
    !Array.isArray(job.chapters) ||
    !job.chapters.length ||
    !modes.includes(job.mode) ||
    !/^\d+$/.test(job.book) ||
    !["yes", "no", null].includes(job.ai) ||
    (["publish", "schedule"].includes(job.mode) && !job.ai) ||
    job.chapters.some((c) => !statuses.has(c.status)) ||
    job.fingerprint !== fingerprint(job)
  ) {
    throw Error("任务文件损坏或计划内容已改变，请重新生成计划");
  }
  return job;
}

export function summary(job) {
  return {
    version: 1,
    book: job.book,
    mode: job.mode,
    ai: job.ai,
    origin: job.origin,
    chapters: job.chapters.map(
      ({ number, title, source, body, status, scheduledAt, evidence }) => ({
        number,
        title,
        source,
        characters: [...body].length,
        status,
        scheduledAt,
        evidence,
      }),
    ),
  };
}

export async function locked(path, fn) {
  const release = await lockfile.lock(path, { realpath: false, stale: 60_000 });
  try {
    return await fn();
  } finally {
    await release();
  }
}

export async function withBrowser(settings, operation) {
  await mkdir(settings.profile, { recursive: true, mode: 0o700 });
  return locked(settings.profile, async () => {
    const { openBrowser } = await import("./browser.js");
    const browser = await openBrowser(settings);
    try {
      const result = await operation(browser);
      await browser.saveSession();
      await rememberBrowserChannel(settings);
      return result;
    } finally {
      await browser.close();
    }
  });
}

export async function runJob(path, settings, confirmed, progress) {
  return locked(path, async () => {
    const job = await loadJob(path);
    if (job.origin !== settings.origin)
      throw Error("任务的后台地址与当前环境不同");
    if (job.mode !== "fill" && !confirmed)
      throw Error("提交前请添加 --confirm");
    if (job.profile && job.profile !== resolve(settings.profile))
      throw Error("请切回该任务绑定的账号和浏览器目录");
    if (
      job.chapters.some((c) => ["uncertain", "submitting"].includes(c.status))
    ) {
      throw Error("存在结果待核对的章节，请查看 report 并执行 resolve");
    }
    if (settings.account)
      progress(
        "本地账号别名 " +
          settings.account +
          " · 作品 " +
          (settings.currentBook?.id === job.book
            ? settings.currentBook.title + " "
            : "") +
          job.book,
      );
    const remaining = job.chapters.filter((c) => !done.has(c.status));
    if (!remaining.length) return job;
    await withBrowser(settings, async (browser) => {
      job.profile = resolve(settings.profile);
      await saveJob(path, job);
      for (const chapter of remaining) {
        try {
          if (
            job.mode === "schedule" &&
            Date.parse(chapter.scheduledAt.replace(" ", "T") + ":00+08:00") <=
              Date.now()
          ) {
            throw Error("计划时刻已过，需要重新排期");
          }
          progress("正在处理第" + chapter.number + "章");
          const result = await browser.perform({
            book: job.book,
            chapter,
            mode: job.mode,
            ai: job.ai,
            scheduledAt: chapter.scheduledAt,
            onSubmit: async () => {
              chapter.status = "submitting";
              chapter.evidence = "正在操作后台，若进程中断须核对";
              await saveJob(path, job);
            },
          });
          if (!done.has(result.status)) throw Error("后台返回未知状态");
          chapter.status = result.status;
          chapter.evidence = result.evidence;
        } catch (error) {
          chapter.status =
            chapter.status === "submitting" ? "uncertain" : "failed";
          chapter.evidence = error.message;
          await saveJob(path, job);
          throw Error(
            "第" +
              chapter.number +
              "章 " +
              chapter.status +
              "：" +
              error.message,
          );
        }
        await saveJob(path, job);
        progress("第" + chapter.number + "章 " + chapter.status);
      }
    });
    return job;
  });
}

export async function resolveChapter(path, number, decision) {
  return locked(path, async () => {
    const job = await loadJob(path);
    const chapter = job.chapters.find((c) => c.number === number);
    if (!chapter || !["submitting", "uncertain"].includes(chapter.status))
      throw Error("该章节没有待核对记录");
    if (decision === "retry") chapter.status = "pending";
    else if (decision === "done")
      chapter.status = {
        fill: "filled",
        draft: "drafted",
        publish: "submitted",
        schedule: "scheduled",
      }[job.mode];
    else throw Error("--as 需为 done 或 retry");
    chapter.evidence = "作者人工核对：" + decision;
    await saveJob(path, job);
    return job;
  });
}

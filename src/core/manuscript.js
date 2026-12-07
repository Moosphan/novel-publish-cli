import { readFile, readdir, stat } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { buffer } from "node:stream/consumers";
import yauzl from "yauzl";

const extensions = /\.(?:md|txt)$/i;
const heading =
  /^第\s*([0-9零〇一二两三四五六七八九十百千]+)\s*[章节回]\s*[-—:：、.]?\s*(.*)$/u;
const fileLimit = 4 * 1024 * 1024;
const totalLimit = 64 * 1024 * 1024;

function numberOf(raw) {
  if (/^\d+$/.test(raw)) return Number(raw);
  const digits = "零一二三四五六七八九";
  raw = raw.replaceAll("两", "二").replaceAll("〇", "零");
  if (![..."十百千"].some((unit) => raw.includes(unit))) {
    return Number([...raw].map((c) => digits.indexOf(c)).join(""));
  }
  let total = 0;
  let current = 0;
  for (const char of raw) {
    const unit = { 十: 10, 百: 100, 千: 1000 }[char];
    if (unit) {
      total += (current || 1) * unit;
      current = 0;
    } else current = digits.indexOf(char);
  }
  return total + current;
}

function decode(bytes) {
  if (bytes[0] === 255 && bytes[1] === 254)
    return new TextDecoder("utf-16le", { fatal: true }).decode(bytes);
  if (bytes[0] === 254 && bytes[1] === 255)
    return new TextDecoder("utf-16be", { fatal: true }).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030", { fatal: true }).decode(bytes);
  }
}

function chapterFrom(name, bytes) {
  const stem = basename(name, extname(name)).trim();
  const lines = decode(bytes)
    .trim()
    .split(/\r\n?|\n/);
  const first = lines[0].replace(/^#{1,6}\s+/, "").trim();
  const file = heading.exec(stem) || /^(\d+)[\s._、-]*(.*)$/.exec(stem);
  const header = heading.exec(first);
  if (header && file && numberOf(file[1]) !== numberOf(header[1]))
    throw Error("章号冲突：" + name);
  const raw = (file || header)?.[1];
  const number = raw && numberOf(raw);
  if (!Number.isSafeInteger(number) || number < 1)
    throw Error("缺少有效章号：" + name);
  const nested = file && heading.exec(file[2]);
  if (nested && numberOf(nested[1]) !== number)
    throw Error("文件名章号冲突：" + name);
  const fileTitle = (nested || file)?.[2]?.trim();
  const titleLine =
    !!header ||
    /^#{1,6}\s/.test(lines[0]) ||
    first === fileTitle ||
    (!fileTitle && lines.length > 1 && first.length <= 40);
  const title = header?.[2] || (titleLine && !header ? first : fileTitle);
  if (!title) throw Error("缺少章节标题：" + name);
  const paragraphs = titleLine ? lines.slice(1) : lines;
  const anotherHeading = paragraphs.some((line) =>
    /^(?:#{1,6}\s+)?第\s*[0-9零〇一二两三四五六七八九十百千]+\s*[章节回](?:\s+.{0,40}|[：:].{1,40}|)$/.test(
      line.trim(),
    ),
  );
  if (anotherHeading)
    throw Error("正文中出现其他章节标题，请按一文件一章拆分：" + name);
  let body = paragraphs.join("\n").trim();
  if (/\.md$/i.test(name))
    body = body
      .replace(/^(?:#{1,6}|>)\s+/gm, "")
      .replace(/\*\*(.+?)\*\*/g, "$1");
  if (!body || body.includes("\0"))
    throw Error("正文为空或包含无效字符：" + name);
  return { number, title, body, source: name };
}

async function* directoryFiles(root, prefix = "") {
  for (const entry of await readdir(join(root, prefix), {
    withFileTypes: true,
  })) {
    if (entry.name.startsWith(".") || entry.name === "__MACOSX") continue;
    const name = join(prefix, entry.name);
    if (entry.isDirectory()) yield* directoryFiles(root, name);
    else if (entry.isFile() && extensions.test(name)) yield name;
  }
}

export async function importChapters(path) {
  const chapters = [];
  let total = 0;
  function budget(size) {
    total += size;
    if (size > fileLimit || total > totalLimit)
      throw Error("稿件超过导入大小限制");
  }
  const info = await stat(path);
  if (info.isDirectory()) {
    for await (const name of directoryFiles(path)) {
      const full = join(path, name);
      budget((await stat(full)).size);
      chapters.push(chapterFrom(name, await readFile(full)));
    }
  } else if (/\.zip$/i.test(path)) {
    const zip = await yauzl.openPromise(path);
    try {
      for await (const entry of zip.eachEntry()) {
        const name = entry.fileName;
        if (
          !extensions.test(name) ||
          name.split("/").some((p) => p.startsWith(".") || p === "__MACOSX")
        )
          continue;
        budget(entry.uncompressedSize);
        chapters.push(
          chapterFrom(
            name,
            await buffer(await zip.openReadStreamPromise(entry)),
          ),
        );
      }
    } finally {
      zip.close();
    }
  } else if (info.isFile() && extensions.test(path)) {
    budget(info.size);
    chapters.push(chapterFrom(basename(path), await readFile(path)));
  } else throw Error("请选择 TXT、Markdown、ZIP 或章节目录");
  if (!chapters.length) throw Error("没有找到章节");
  chapters.sort((a, b) => a.number - b.number);
  chapters.forEach((ch, i) => {
    if (chapters[i - 1]?.number === ch.number)
      throw Error("重复章号：" + ch.number);
  });
  return chapters;
}

export function scheduleTimes(count, date, times, now = Date.now()) {
  const midnight = Date.parse(date + "T00:00:00Z");
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(midnight) ||
    new Date(midnight).toISOString().slice(0, 10) !== date
  )
    throw Error("日期无效");
  const slots = String(times)
    .split(",")
    .map((s) => s.trim())
    .sort();
  if (
    new Set(slots).size !== slots.length ||
    slots.some((s) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(s))
  )
    throw Error("时段需要唯一的 HH:mm");
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(midnight + Math.floor(i / slots.length) * 86400000)
      .toISOString()
      .slice(0, 10);
    const slot = day + " " + slots[i % slots.length];
    if (Date.parse(slot.replace(" ", "T") + ":00+08:00") <= now)
      throw Error("排期必须晚于当前时间");
    return slot;
  });
}

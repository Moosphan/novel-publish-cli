import { open, readFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";

import { isTagCode, validateTagCodes } from "./catalog-codes.js";

const flags = {
  title: "title",
  "contract-mode": "contractMode",
  channel: "channel",
  activity: "activity",
  protagonist: "protagonist",
  protagonist2: "protagonist2",
  synopsis: "synopsis",
  cover: "cover",
  "reading-tags": "readingTags",
  "content-tags": "contentTags",
};
const createFields = new Set(Object.values(flags));
export const groupedTagFlags = {
  "reading-category": ["readingTags", "category"],
  "reading-theme": ["readingTags", "theme"],
  "reading-role": ["readingTags", "role"],
  "reading-plot": ["readingTags", "plot"],
  "content-plot": ["contentTags", "plot"],
  "content-emotion": ["contentTags", "emotion"],
  "content-character": ["contentTags", "character"],
  "content-worldview": ["contentTags", "worldview"],
};
const updateFields = new Set([
  "cover",
  "synopsis",
  "protagonist",
  "protagonist2",
  "readingTags",
  "contentTags",
]);
const maxCoverBytes = 5 * 1024 * 1024;
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function requireObject(value, field) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error(field + " 须为 JSON 对象");
}

function requiredText(value, field) {
  if (typeof value !== "string" || !value.trim())
    throw Error(field + " 须为非空字符串");
  return value.trim();
}

function tagList(value, field, max) {
  if (!Array.isArray(value)) throw Error(field + " 须为标签数组");
  const tags = value.map((item) => requiredText(item, field));
  if (new Set(tags).size !== tags.length) throw Error(field + " 含重复标签");
  if (tags.length > max) throw Error(field + " 最多可选 " + max + " 项");
  return tags;
}

function normalizeTags(value, field, action) {
  const reading = field === "readingTags";
  if (Array.isArray(value)) {
    if (!value.length) throw Error(field + " 须至少指定一个标签");
    return tagList(value, field, reading ? 7 : 11);
  }
  requireObject(value, field);
  const limits = reading
    ? { theme: 2, role: 2, plot: 2 }
    : { plot: 4, emotion: 2, character: 4, worldview: 1 };
  const groups = {};
  if (reading && (action === "create" || Object.hasOwn(value, "category")))
    groups.category = requiredText(value.category, field + ".category");
  for (const [key, items] of Object.entries(value)) {
    if (reading && key === "category") continue;
    if (!Object.hasOwn(limits, key)) throw Error(field + " 未知标签组 " + key);
    groups[key] = tagList(items, field + "." + key, limits[key]);
  }
  if (
    !Object.keys(groups).length ||
    (action === "create" &&
      !reading &&
      !Object.values(groups).some((items) => items.length))
  )
    throw Error(field + " 须至少指定一个标签");
  return groups;
}

// Return the checked bytes so the upload never reopens the path after validation.
export async function readCoverFile(path) {
  const handle = await open(path, "r");
  let buffer;
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw Error("cover 须为普通图片文件");
    if (stat.size > maxCoverBytes) throw Error("cover 最大为 5 MiB");
    buffer = await handle.readFile();
  } finally {
    await handle.close();
  }
  if (buffer.length > maxCoverBytes) throw Error("cover 最大为 5 MiB");
  let format;
  if (buffer.subarray(0, 8).equals(pngHeader)) format = "png";
  else if (buffer[0] === 0xff && buffer[1] === 0xd8) format = "jpeg";
  else throw Error("cover 须为 JPEG 或 PNG 图片");

  const { default: sharp } = await import("sharp");
  const image = sharp(buffer, {
    limitInputPixels: 600 * 800,
    failOn: "warning",
  });
  let metadata;
  try {
    metadata = await image.metadata();
  } catch {
    throw Error("cover 图片损坏或尺寸超限，须为 600×800 的 JPEG 或 PNG");
  }
  if (metadata.width !== 600 || metadata.height !== 800)
    throw Error("cover 图片尺寸须为 600×800");
  try {
    await image.raw().toBuffer();
  } catch {
    throw Error("cover 图片解码失败，请使用完整的 JPEG 或 PNG");
  }
  return { name: basename(path), mimeType: "image/" + format, buffer };
}

export async function loadBookSpec(values, action) {
  if (!["create", "update"].includes(action)) throw Error("未知作品操作");
  let data = {};
  if (values.file !== undefined) {
    requiredText(values.file, "--file");
    const path = resolve(values.file);
    const contents = await readFile(path, "utf8");
    try {
      data = JSON.parse(contents.replace(/^\uFEFF/, ""));
    } catch {
      throw Error("作品资料文件不是有效 JSON：" + path);
    }
    requireObject(data, "--file");
    if (Object.hasOwn(data, "cover")) {
      requiredText(data.cover, "cover");
      data.cover = resolve(dirname(path), data.cover);
    }
  }

  const grouped = {};
  for (const [flag, value] of Object.entries(values)) {
    if (flag === "file") continue;
    if (Object.hasOwn(groupedTagFlags, flag)) {
      const [key, group] = groupedTagFlags[flag];
      const parts = [value]
        .flat()
        .flatMap((entry) => requiredText(entry, "--" + flag).split(/[,，]/));
      if (group === "category" && parts.length !== 1)
        throw Error("--reading-category 只能指定一个主分类");
      grouped[key] ??= {};
      grouped[key][group] = group === "category" ? parts[0] : parts;
      continue;
    }
    if (!Object.hasOwn(flags, flag)) throw Error("未知参数 --" + flag);
    const key = flags[flag];
    if (Object.hasOwn(data, key))
      throw Error("资料文件和命令行重复指定 " + key);
    data[key] =
      key === "readingTags" || key === "contentTags"
        ? requiredText(value, "--" + flag).split(/[,，]/)
        : value;
  }
  for (const [key, groups] of Object.entries(grouped)) {
    if (Object.hasOwn(data, key))
      throw Error(key + " 的分组参数与资料文件或标签简写重复指定");
    data[key] = groups;
  }

  const allowed = action === "create" ? createFields : updateFields;
  for (const key of Object.keys(data)) {
    if (!allowed.has(key)) throw Error(action + " 不支持字段 " + key);
  }
  if (action === "update" && !Object.keys(data).length)
    throw Error("更新作品时须指定要修改的字段");
  if (action === "create") {
    if (!["serial", "completed"].includes(data.contractMode))
      throw Error("--contract-mode 需为 serial 或 completed");
    if (
      typeof data.title !== "string" ||
      !/^[a-zA-Z0-9一-龥，：！？【】]{1,15}$/u.test(data.title) ||
      /\s/u.test(data.title)
    )
      throw Error(
        "title 须为 1 至 15 字，支持中英文、数字及 ，：！？【】，不得含空格",
      );
  }
  if (
    Object.hasOwn(data, "channel") &&
    !["male", "female"].includes(data.channel)
  )
    throw Error("--channel 需为 male 或 female");
  if (Object.hasOwn(data, "activity")) {
    data.activity = requiredText(data.activity, "activity");
    if (
      isTagCode(data.activity) ||
      (data.activity.startsWith("act-") &&
        !/^act-[0-9a-f]{16}$/.test(data.activity))
    )
      throw Error("activity 活动代号无效 " + data.activity);
  }
  for (const key of ["protagonist", "protagonist2"]) {
    if (!Object.hasOwn(data, key)) continue;
    data[key] = requiredText(data[key], key);
    if (data[key].length > 5) throw Error(key + " 最多 5 字");
  }
  if (data.protagonist && data.protagonist === data.protagonist2)
    throw Error("两个主角名须不同");
  if (Object.hasOwn(data, "synopsis")) {
    data.synopsis = requiredText(data.synopsis, "synopsis");
    const length = data.synopsis.replace(/[\r\n]/g, "").length;
    if (length < 50 || length > 500)
      throw Error("synopsis 长度须为 50 至 500 字");
  }
  for (const key of ["readingTags", "contentTags"]) {
    if (!Object.hasOwn(data, key)) continue;
    data[key] = normalizeTags(data[key], key, action);
    validateTagCodes(data[key], key, data.channel);
  }
  if (Object.hasOwn(data, "cover")) {
    requiredText(data.cover, "cover");
    data.cover = resolve(data.cover);
    await readCoverFile(data.cover);
  }
  return data;
}

import { createHash } from "node:crypto";
// Long-form author-console dictionaries transcribed from the 2026-10-25
// fanqie-reading-{female,male} and fanqie-content-tags reference snapshots.
// Keep published codes when updating the snapshot, including live-only x codes.
import data from "../../catalog-data.json" with { type: "json" };

export const tagRows = [
  {
    key: "readingTags",
    row: "#selectRow .select-view",
    label: "阅读标签",
    groups: { category: "主分类", theme: "主题", role: "角色", plot: "情节" },
  },
  {
    key: "contentTags",
    row: "#activitySelectRow .select-view",
    label: "内容标签",
    groups: {
      plot: "情节",
      emotion: "情感",
      character: "人设",
      worldview: "世界观",
    },
  },
];
function scope(channel, key) {
  if (key === "contentTags") return "ct";
  if (channel === "female") return "fr";
  if (channel === "male") return "mr";
  throw Error("使用阅读标签代号时须先选择频道");
}

export function groupOptions(channel, key, group) {
  return Object.entries(data[scope(channel, key)][group]).map(
    ([code, name]) => ({ code, name }),
  );
}

function digest(value) {
  return createHash("sha256").update(value, "utf8").digest("hex").slice(0, 16);
}

export function tagCode(channel, key, group, name) {
  return (
    groupOptions(channel, key, group).find((option) => option.name === name)
      ?.code ?? scope(channel, key) + "-" + group + "-x" + digest(name)
  );
}
export function isTagCode(input) {
  return /^(fr|mr|ct)-/.test(input);
}
// Live-only tags have stable hashes but membership can only be checked on the form.
export function validateTagCodes(tags, field, channel) {
  const reading = field === "readingTags";
  let readingScope = channel && scope(channel, "readingTags");
  const entries = Array.isArray(tags) ? [[null, tags]] : Object.entries(tags);
  for (const [expectedGroup, values] of entries) {
    for (const input of [values].flat()) {
      if (input.startsWith("act-"))
        throw Error(field + " 不能使用活动代号 " + input);
      if (!isTagCode(input)) continue;
      const match = /^(fr|mr|ct)-([a-z]+)-(\d+|x[0-9a-f]{16})$/.exec(input);
      if (!match) throw Error(field + " 标签代号格式错误 " + input);
      const [, prefix, group, token] = match;
      const codeField = prefix === "ct" ? "contentTags" : "readingTags";
      if (codeField !== field)
        throw Error(field + " 不接受此标签代号 " + input);
      if (
        !Object.hasOwn(data[prefix], group) ||
        (expectedGroup && expectedGroup !== group)
      )
        throw Error(field + " 标签代号分组不符 " + input);
      if (reading) {
        if (readingScope && readingScope !== prefix)
          throw Error("阅读标签代号的频道不一致 " + input);
        readingScope = prefix;
      }
      if (!token.startsWith("x") && !Object.hasOwn(data[prefix][group], input))
        throw Error("离线字典没有该标签代号 " + input);
    }
  }
}

export function activityCode(name) {
  return "act-" + digest(name);
}

export async function selectedChannel(page) {
  for (const [channel, name] of [
    ["male", "男频"],
    ["female", "女频"],
  ]) {
    const radio = page
      .getByRole("radio", { name, exact: true })
      .and(page.locator("input[name=pindao]"));
    if ((await radio.count()) === 1 && (await radio.isChecked()))
      return channel;
  }
}
export async function openTags(page, definition) {
  const row = page.locator(definition.row);
  if (
    !(await row.isVisible()) ||
    !(await row.isEnabled()) ||
    (await row.getAttribute("aria-disabled")) === "true"
  )
    throw Error(definition.label + "不可编辑，请核对签约或锁定状态");
  await row.click();
  const modal = page.locator(".arco-modal:visible").filter({
    has: page
      .locator(".arco-modal-title")
      .getByText(definition.label, { exact: true }),
  });
  await modal.waitFor();
  return modal;
}
export async function readTagItems(modal, definition) {
  await modal
    .locator(".category-choose-item")
    .first()
    .waitFor({ state: "attached" });
  const items = await modal
    .locator(".category-choose-item")
    .evaluateAll((nodes) =>
      nodes.map((el) => ({
        name: (
          el.querySelector(".category-choose-item-title") || el
        ).textContent.trim(),
        label: el
          .closest(".category-choose-section")
          ?.querySelector(".category-choose-section-title")
          ?.textContent.trim(),
        active: el.classList.contains("active"),
      })),
    );
  return items.map((item, index) => {
    const group = Object.keys(definition.groups).find(
      (key) => definition.groups[key] === item.label,
    );
    if (item.label && !group) throw Error("未知标签组 " + item.label);
    return { ...item, group, index };
  });
}

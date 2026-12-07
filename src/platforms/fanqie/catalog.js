import {
  activityCode,
  groupOptions,
  openTags,
  readTagItems,
  tagCode,
  tagRows,
} from "./catalog-codes.js";
import { chooseRadio, openCreateForm } from "./create-book.js";

const modes = [
  { code: "serial", name: "连载模式" },
  { code: "completed", name: "完本模式" },
];

function base(channel, source) {
  if (!["male", "female"].includes(channel))
    throw Error("--channel 须为 male 或 female");
  return {
    source,
    channel,
    category: null,
    contractModes: [],
    activities: null,
    readingTags: {},
    contentTags: {},
  };
}

function categoryOption(catalog, input) {
  if (input === undefined) return;
  const matches = (catalog.readingTags.category || []).filter(
    (option) => option.code === input || option.name === input,
  );
  if (matches.length !== 1) throw Error("频道下找不到唯一的主分类 " + input);
  return matches[0];
}

export function offlineOptions(channel, { category } = {}) {
  const catalog = base(channel, "offline");
  catalog.contractModes = modes.map((option) => ({ ...option }));
  for (const def of tagRows) {
    for (const group of Object.keys(def.groups))
      catalog[def.key][group] = groupOptions(channel, def.key, group);
  }
  catalog.category = categoryOption(catalog, category)?.code ?? null;
  return catalog;
}

async function readModes(page) {
  const radios = page.locator("input[name=signPattern]");
  const fixed = page
    .locator(".input-hint.text-form-item")
    .filter({ has: page.getByText("签约模式", { exact: true }) })
    .locator(".edit-name");
  await radios.first().or(fixed).first().waitFor({ state: "attached" });
  if (await fixed.isVisible()) {
    const name = (await fixed.innerText()).trim();
    const found = modes.find((option) => option.name === name);
    if (!found) throw Error("无法识别签约模式 " + name);
    return [found];
  }
  const available = [];
  for (const [index, mode] of modes.entries()) {
    const radio = page.locator(
      'input[name=signPattern][value="' + index + '"]',
    );
    if ((await radio.count()) && (await radio.isEnabled()))
      available.push(mode);
  }
  if (!available.length) throw Error("当前表单没有可用的签约模式");
  return available;
}

async function dismiss(modal) {
  const cancel = modal
    .getByRole("button", { name: "取消", exact: true })
    .or(modal.locator(".arco-modal-close-icon"));
  if (await cancel.first().isVisible()) await cancel.first().click();
  else await modal.getByRole("button", { name: "确认", exact: true }).click();
  await modal.waitFor({ state: "hidden" });
}

export async function options(page, origin, channel, { category } = {}) {
  const catalog = base(channel, "live");
  // The form does not render an empty activity list. Only a successful list
  // response distinguishes an empty result from an unavailable activity feed.
  let activityFeedLoaded = false;
  const pending = [];
  const observe = (response) => {
    const url = new URL(response.url());
    if (
      url.origin !== new URL(origin).origin ||
      !/essay|activit/i.test(url.pathname) ||
      !response.ok()
    )
      return;
    pending.push(
      response
        .json()
        .then((body) => {
          if (
            String(body?.code) === "0" &&
            Array.isArray(body.data?.activity_list)
          )
            activityFeedLoaded = true;
        })
        .catch(() => {}),
    );
  };
  page.on("response", observe);
  try {
    await openCreateForm(page, origin);
    catalog.contractModes = await readModes(page);
    const radio = page
      .getByRole("radio", {
        name: channel === "female" ? "女频" : "男频",
        exact: true,
      })
      .and(page.locator("input[name=pindao]"));
    await chooseRadio(radio);
    if (!(await radio.isChecked())) throw Error("频道回读不符");
    for (const def of tagRows) {
      const modal = await openTags(page, def);
      const items = await readTagItems(modal, def);
      for (const item of items) {
        if (!item.group) throw Error(def.label + "缺少标签组");
        const group = (catalog[def.key][item.group] ??= []);
        const code = tagCode(channel, def.key, item.group, item.name);
        if (group.some((option) => option.code === code))
          throw Error("标签代号重复 " + code);
        group.push({ code, name: item.name });
      }
      if (def.key === "readingTags" && category !== undefined) {
        const selected = categoryOption(catalog, category);
        const index = items.findIndex(
          (item) => item.group === "category" && item.name === selected.name,
        );
        const choice = modal.locator(".category-choose-item").nth(index);
        if (!items[index].active) await choice.click();
        if (!(await choice.evaluate((el) => el.classList.contains("active"))))
          throw Error("主分类回读不符");
        await modal.getByRole("button", { name: "确认", exact: true }).click();
        await modal.waitFor({ state: "hidden" });
        await page
          .locator(def.row)
          .getByText(selected.name, { exact: true })
          .waitFor();
        catalog.category = selected.code;
      } else await dismiss(modal);
    }
    await Promise.all(pending);
    const names = (
      await page
        .locator(".create-activity:visible .essay-activity-item-info-link-name")
        .allTextContents()
    ).map((s) => s.trim());
    if (names.length || activityFeedLoaded)
      catalog.activities = names.map((name) => ({
        code: activityCode(name),
        name,
      }));
    return catalog;
  } finally {
    page.off("response", observe);
  }
}

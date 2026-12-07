import { readCoverFile } from "./book-spec.js";
import {
  isTagCode,
  openTags,
  readTagItems,
  selectedChannel,
  tagCode,
  tagRows,
} from "./catalog-codes.js";

function matchTag(items, input, channel, definition, group) {
  const matches = items.filter((item) => {
    if (group && item.group !== group) return false;
    if (!isTagCode(input)) return item.name === input;
    return (
      item.group &&
      tagCode(channel, definition.key, item.group, item.name) === input
    );
  });
  if (matches.length !== 1)
    throw Error(
      definition.label +
        "找不到唯一选项 " +
        [definition.groups[group], input].filter(Boolean).join(" / "),
    );
  return matches[0];
}

// A platform label can occur in several groups. Keep duplicate chips so we
// can verify that clearing one occurrence preserves the other.
async function displayedTags(row) {
  return row.evaluate((el) =>
    Array.from(el.querySelectorAll(".item-title, :scope > span"))
      .map((chip) => chip.textContent.trim())
      .filter((name) => name && name !== "请选择作品标签")
      .sort(),
  );
}

export async function chooseTags(page, spec, update = false) {
  const checks = [];
  let changed = false;
  const channel = await selectedChannel(page);
  for (const def of tagRows) {
    const tags = spec[def.key];
    if (!tags || (Array.isArray(tags) && !tags.length)) continue;
    const row = page.locator(def.row);
    const modal = await openTags(page, def);
    const items = await readTagItems(modal, def);
    const activeNames = items
      .filter((item) => item.active)
      .map((item) => item.name)
      .sort();
    if (
      update &&
      JSON.stringify(activeNames) !== JSON.stringify(await displayedTags(row))
    )
      throw Error(def.label + "原有标签回读不符，无法安全修改");
    const groups = new Set();
    const requested = new Set();
    const entries = Array.isArray(tags)
      ? [[undefined, tags]]
      : Object.entries(tags);
    for (const [group, values] of entries) {
      if (group && !Object.hasOwn(def.groups, group))
        throw Error("未知标签组 " + group);
      if (group) {
        if (!items.some((item) => item.group === group))
          throw Error(
            def.label +
              "找不到唯一选项 " +
              def.groups[group] +
              " / " +
              [values].flat().join("、"),
          );
        groups.add(group);
      }
      for (const input of [values].flat()) {
        const item = matchTag(items, input, channel, def, group);
        if (update && !item.group) throw Error("无法核对原有标签分组");
        if (requested.has(item.index)) throw Error("重复标签 " + input);
        requested.add(item.index);
        groups.add(item.group);
      }
    }
    const expected = items.filter(
      (item) =>
        requested.has(item.index) ||
        (item.active && !(update && groups.has(item.group))),
    );
    const choices = modal.locator(".category-choose-item");
    const removing = items.filter(
      (item) =>
        update &&
        item.active &&
        groups.has(item.group) &&
        !requested.has(item.index),
    );
    const adding = items.filter(
      (item) => !item.active && requested.has(item.index),
    );
    for (const item of [...removing, ...adding])
      await choices.nth(item.index).click();
    changed ||= removing.length + adding.length > 0;
    const actual = (await readTagItems(modal, def)).filter(
      (item) => item.active,
    );
    const keys = (list) =>
      JSON.stringify(list.map((item) => [item.group, item.name]).sort());
    if (keys(actual) !== keys(expected))
      throw Error(def.label + "选中状态不符");
    await modal.getByRole("button", { name: "确认", exact: true }).click();
    await modal.waitFor({ state: "hidden" });
    const counts = new Map();
    for (const item of expected)
      counts.set(item.name, (counts.get(item.name) || 0) + 1);
    for (const item of removing)
      if (!counts.has(item.name)) counts.set(item.name, 0);
    checks.push(async () => {
      if (
        update &&
        JSON.stringify(await displayedTags(row)) !==
          JSON.stringify(expected.map((item) => item.name).sort())
      )
        throw Error(def.label + "标签回读不符");
      for (const [name, count] of counts)
        if (
          (await row
            .getByText(name, { exact: true })
            .filter({ visible: true })
            .count()) !== count
        )
          throw Error("标签回读不符 " + name);
    });
  }
  return {
    changed,
    verify: async () => {
      for (const check of checks) await check();
    },
  };
}

const coverSelector = ".cover-image > img[alt=cover]";
export async function chooseCover(page, path) {
  const file = await readCoverFile(path);
  const before = await page
    .locator(coverSelector)
    .evaluateAll(([img]) => img?.src || "");
  await page.getByRole("button", { name: "选择封面", exact: true }).click();
  const panel = page.locator(".ai-cover-enter:visible, .cover-modal:visible");
  await panel.waitFor();
  const localTab = panel.getByText("本地上传", { exact: true });
  if (await localTab.isVisible()) await localTab.click();
  const local = panel.locator(".ai-cover-local:visible");
  const cropRequired = await local.isVisible();
  const scope = cropRequired
    ? local
    : panel.locator(".cover-modal-upload:visible");
  // A private CDN can be unreachable even when the console accepts the file.
  // In that case verify the selected image against this upload's receipt.
  let receipt;
  const observe = (response) => {
    const url = new URL(response.url());
    if (
      url.origin === new URL(page.url()).origin &&
      url.pathname.replace(/\/$/, "") === "/api/author/data/upload_pic_v1/v0" &&
      response.request().method() === "POST" &&
      response.ok()
    ) {
      receipt = response
        .json()
        .then((payload) =>
          payload.code === 0 && typeof payload.data?.pic_url === "string"
            ? payload.data.pic_url
            : null,
        )
        .catch(() => null);
    }
  };
  page.on("response", observe);
  try {
    await scope.locator("input[type=file]").setInputFiles(file);
    if (cropRequired)
      await local
        .getByRole("button", { name: "确认上传", exact: true })
        .click();
    await (cropRequired ? local : panel)
      .getByRole("button", { name: "确定", exact: true })
      .click();
    await panel.waitFor({ state: "hidden" });
  } finally {
    page.off("response", observe);
  }
  const receiptUrl = await receipt;
  const preview = await page.waitForFunction(
    ({ selector, before, receiptUrl }) => {
      const img = document.querySelector(selector);
      if (!img?.src || img.src === before) return false;
      const source = new URL(img.src);
      const uploaded = receiptUrl && new URL(receiptUrl, location.href);
      const matched =
        uploaded &&
        source.origin === uploaded.origin &&
        source.pathname === uploaded.pathname;
      return (matched || (img.complete && img.naturalWidth > 0)) && img.src;
    },
    { selector: coverSelector, before, receiptUrl },
  );
  const expected = await preview.jsonValue();
  await preview.dispose();
  return async () => {
    if (
      (await page.locator(coverSelector).evaluate((img) => img.src)) !==
      expected
    )
      throw Error("封面回读不符");
  };
}

export function fields(page) {
  const placeholder = (name) => page.getByPlaceholder(name, { exact: true });
  return {
    title: placeholder("请输入作品名称"),
    protagonist: placeholder("请输入主角名1"),
    protagonist2: placeholder("请输入主角名2"),
    synopsis: page.locator("textarea:visible"),
  };
}

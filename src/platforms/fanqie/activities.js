const titleSelector = ".essay-activity-item-info-link-name";
const checkedSelector = ".essay-activity-item-radio-icon-selected";
const uncheckedSelector = ".essay-activity-item-radio-icon-unselect";

export async function setActivity(page, name) {
  const items = page.locator(".create-activity:visible .essay-activity-item");
  const selected = items.filter({ has: page.locator(checkedSelector) });
  const names = (await items.locator(titleSelector).allTextContents()).map(
    (s) => s.trim(),
  );
  if (name && names.filter((s) => s === name).length !== 1)
    throw Error("当前页面未找到唯一匹配的征文活动：" + name);
  for (const item of await items.all()) {
    const title = (await item.locator(titleSelector).innerText()).trim();
    const expected = title === name;
    if (
      (await item
        .locator(checkedSelector + "," + uncheckedSelector)
        .count()) !== 1
    )
      throw Error("无法识别征文活动的选择状态：" + title);
    if ((await item.locator(checkedSelector).count()) > 0 !== expected) {
      await item.locator(".essay-activity-item-radio").click();
      await item
        .locator(expected ? checkedSelector : uncheckedSelector)
        .waitFor({ state: "attached" });
    }
  }
  return async () => {
    const actual = (
      await selected.locator(titleSelector).allTextContents()
    ).map((s) => s.trim());
    if (name ? actual.length !== 1 || actual[0] !== name : actual.length !== 0)
      throw Error("征文活动回读不符，请核对参赛选择");
  };
}

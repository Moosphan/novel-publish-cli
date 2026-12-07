export async function setPicker(page, input, value, date) {
  if ((await input.inputValue()) === value) return;
  await input.click();
  const popup = page.locator(
    date
      ? ".arco-picker-container:visible"
      : ".arco-timepicker-container:visible",
  );
  if (!(await input.isEditable())) await popup.waitFor();
  if (date && (await page.locator(".arco-picker-container:visible").count())) {
    const panel = page.locator(".arco-picker-container:visible");
    const [year, month, day] = value.split("-").map(Number);
    const target = year * 12 + month;
    const header = panel.locator(".arco-picker-header-value");
    for (let step = 0; step < 120; step++) {
      const previous = await header.innerText();
      const parts = previous.match(/(\d{4})\D+(\d{1,2})/);
      if (!parts) throw Error("无法识别日历年月");
      const current = Number(parts[1]) * 12 + Number(parts[2]);
      if (current === target) {
        await panel
          .locator(".arco-picker-cell-in-view:not(.arco-picker-cell-disabled)")
          .getByText(String(day), { exact: true })
          .click();
        return;
      }
      await panel
        .locator(".arco-picker-header-icon")
        .nth(current < target ? 2 : 1)
        .click();
      await page.waitForFunction(
        (old) => {
          const activeHeader = Array.from(
            document.querySelectorAll(".arco-picker-header-value"),
          ).find((el) => el.getClientRects().length);
          return activeHeader && activeHeader.innerText !== old;
        },
        previous,
        { timeout: 5000 },
      );
    }
    throw Error("定时日期超出可定位范围");
  }
  const timePanel = page.locator(".arco-timepicker-container:visible");
  if (!date && (await timePanel.count())) {
    const values = value.split(":");
    for (const [index, part] of values.entries())
      await timePanel
        .locator(".arco-timepicker-list")
        .nth(index)
        .getByText(part, { exact: true })
        .click();
    await timePanel.getByRole("button", { name: "确定", exact: true }).click();
    return;
  }
  await input.fill(value);
  await input.press("Tab");
}

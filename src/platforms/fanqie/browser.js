import path from "node:path";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

import { restoreSession, saveSession } from "./browser-session.js";
import { setPicker } from "./picker.js";
import { listBooks, loginAccount } from "./books.js";
import { chooseRadio, createBook, updateBook } from "./create-book.js";

export async function openBrowser({
  profile,
  origin = "https://fanqienovel.com",
  headless = false,
  channel,
  sessionFile,
}) {
  const context = await chromium.launchPersistentContext(profile, {
    headless,
    channel,
    timezoneId: "Asia/Shanghai",
  });
  try {
    await restoreSession(context, sessionFile);
  } catch (error) {
    await context.close();
    throw error;
  }
  const page = context.pages()[0] || (await context.newPage());
  page.setDefaultTimeout(10000);
  function management(book) {
    if (!/^\d+$/.test(book)) throw Error("无效作品 ID");
    return origin + "/main/writer/chapter-manage/" + book;
  }
  function verify(url, actualUrl = page.url()) {
    const actual = new URL(actualUrl);
    const expected = new URL(url);
    const requested = expected.pathname.replace(/\/$/, "");
    let pathname = actual.pathname.replace(/\/$/, "");
    if (requested.startsWith("/main/writer/chapter-manage/")) {
      // The console appends &bookTitle after loading the work.
      pathname = pathname.split("&", 1)[0];
    }
    if (actual.origin !== expected.origin || pathname !== requested)
      throw Error("页面地址或作品 ID 不符，请先登录");
  }
  async function guard() {
    if (
      await page
        .locator(
          '.arco-message-error:visible,.arco-notification-error:visible,[class*="captcha"]:visible,iframe[src*="captcha"]:visible',
        )
        .count()
    )
      throw Error("页面要求验证或报告错误");
  }
  async function perform({ book, chapter, mode, ai, scheduledAt, onSubmit }) {
    if (
      !["fill", "draft", "publish", "schedule"].includes(mode) ||
      (["publish", "schedule"].includes(mode) && !["yes", "no"].includes(ai))
    )
      throw Error("无效模式或 AI 选项");
    const manage = management(book);
    const editor = origin + "/main/writer/" + book + "/publish/";
    function verifyEditor() {
      const url = new URL(page.url());
      const path = new URL(editor).pathname;
      // Autosave changes the new-editor route to this book's assigned draft ID.
      if (
        url.origin === origin &&
        url.pathname.startsWith(path) &&
        /^\d+\/?$/.test(url.pathname.slice(path.length))
      )
        return;
      verify(editor);
    }
    await page.goto(manage, { waitUntil: "domcontentloaded", timeout: 30000 });
    verify(manage);
    await page
      .getByText(/新建章节|创建章节/)
      .first()
      .waitFor();
    await guard();
    const expectedStatus = {
      draft: /^草稿$/,
      publish: /^(审核中|已发布)$/,
      schedule: /^(定时发布|待发布|审核中)$/,
    }[mode];
    const chapterLabel = new RegExp(
      "^第\\s*" +
        Number(chapter.number) +
        "\\s*章\\s*" +
        chapter.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
        "$",
    );
    const numberLabel = new RegExp(
      "第\\s*" + Number(chapter.number) + "\\s*章",
    );
    const rowSelector = "tr:visible,.chapter-item:visible,.chapter-row:visible";
    async function findChapter(list, scope = list) {
      const seen = new Set();
      for (;;) {
        await scope
          .locator(
            "tr:visible:has(td),.chapter-item:visible,.chapter-row:visible",
          )
          .first()
          .or(
            scope
              .getByText(/暂无章节|暂无数据|还没有章节|暂无草稿/)
              .filter({ visible: true })
              .first(),
          )
          .first()
          .waitFor();
        const rows = scope.locator(rowSelector);
        const fingerprint = JSON.stringify(await rows.allInnerTexts());
        if (seen.has(fingerprint)) throw Error("章节分页未更新");
        seen.add(fingerprint);
        const matches = rows.filter({ hasText: numberLabel });
        if (await matches.count()) {
          if (
            (await matches.count()) !== 1 ||
            !(await matches.getByText(chapterLabel).count())
          )
            throw Error("章号已被占用或标题不一致");
          const cells = await matches
            .locator("td,[role=cell],.chapter-status,.publish-time")
            .evaluateAll((elements) =>
              elements
                .filter((el) => !el.querySelector("button,a,[role=button]"))
                .map((el) => el.innerText.trim()),
            );
          return { text: await matches.innerText(), cells };
        }
        const next = scope.locator(".arco-pagination-item-next:visible");
        if (
          !(await next.count()) ||
          (await next.getAttribute("aria-disabled")) === "true" ||
          /disabled/.test(await next.getAttribute("class"))
        )
          return null;
        await next.click();
        await list.waitForFunction(
          ({ selector, old }) =>
            JSON.stringify(
              Array.from(
                document.querySelectorAll(selector),
                (e) => e.innerText,
              ),
            ) !== old,
          { selector: "tr,.chapter-item,.chapter-row", old: fingerprint },
          { timeout: 5000 },
        );
      }
    }
    async function findInBook(list) {
      const published = await findChapter(list);
      if (published) return published;
      const tab = list
        .locator("[role=tab]:visible,.arco-tabs-header-title:visible")
        .filter({ hasText: /^草稿箱(?:\s*[（(]?\d+[）)]?)?$/ });
      if (!(await tab.count())) return null;
      await tab.click();
      const panel = list
        .locator(
          "[role=tabpanel]:visible,.arco-tabs-content-item-active:visible",
        )
        .first();
      await panel.waitFor();
      // An active tab marker ties the visible list to the named draft box.
      if (
        (await tab.getAttribute("aria-selected")) !== "true" &&
        !/active/.test(await tab.getAttribute("class"))
      )
        throw Error("无法确认草稿箱已打开");
      const result = await findChapter(list, panel);
      return (
        result && { ...result, draftBox: true, text: "草稿箱 " + result.text }
      );
    }
    function calendarMinute(cell) {
      const match = cell
        .trim()
        .match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})(?::[0-5]\d)?$/);
      return match && match[1] + " " + match[2];
    }
    const verified = (evidence) =>
      evidence &&
      (evidence.draftBox
        ? mode === "draft"
        : evidence.cells.some((cell) => expectedStatus?.test(cell)) &&
          (mode !== "schedule" ||
            evidence.cells.some(
              (cell) => calendarMinute(cell) === scheduledAt,
            )));
    const existing = await findInBook(page);
    if (existing) {
      if (verified(existing))
        return { status: "skipped", evidence: existing.text };
      throw Error("该章已存在，当前状态与目标操作不符");
    }
    await page.goto(editor + "?enter_from=newchapter", {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });
    verifyEditor();
    const title = page.locator(
      'input[placeholder*="标题"],input[name="title"]',
    );
    const number = page.locator(
      ".serial-editor-title-left input,.left-input input",
    );
    const body = page
      .locator(
        ".ProseMirror[contenteditable=true]:not(.outline-editor *),textarea[name=content]",
      )
      .filter({ visible: true });
    await title.waitFor();
    await guard();
    const readBody = () =>
      body.evaluate((el) => {
        if (el.value !== undefined) return el.value;
        // ProseMirror appends a non-manuscript empty paragraph after the text.
        return el.innerText.replace(/\n+$/, "");
      });
    if (
      (await title.inputValue()) ||
      (await readBody()).trim() ||
      (await page.locator(".arco-modal:visible").count())
    )
      throw Error("已有草稿或弹窗，请手动处理");
    await number.fill(String(chapter.number));
    await title.fill(chapter.title);
    if (await body.evaluate((el) => el.tagName === "TEXTAREA")) {
      await body.fill(chapter.body);
    } else {
      // Chromium turns a multiline fill into nested divs and expands empty lines.
      // Insert each line as text and let the editor handle explicit hard breaks.
      await body.focus();
      const lines = chapter.body.split("\n");
      for (const [index, line] of lines.entries()) {
        if (index) await page.keyboard.press("Shift+Enter");
        if (line) await page.keyboard.insertText(line);
      }
    }
    if (
      (await readBody()) !== chapter.body ||
      (await title.inputValue()) !== chapter.title ||
      (await number.inputValue()) !== String(chapter.number)
    )
      throw Error("编辑器回读不符");
    if (mode === "fill") {
      const dir = path.join(path.dirname(profile), "previews", String(book));
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const preview = path.join(
        dir,
        Number(chapter.number) + "-" + Date.now() + ".png",
      );
      await page.screenshot({ path: preview });
      return { status: "filled", evidence: "编辑器回读一致，截图 " + preview };
    }
    await guard();
    verifyEditor();
    await onSubmit();
    await page.getByRole("button", { name: "下一步", exact: true }).click();
    const dialog = page.locator(".arco-modal:visible").filter({
      has: page.getByRole("button", { name: /^(确认发布|确认提交)$/ }),
    });
    const detection = page
      .locator(".arco-modal:visible")
      .filter({ hasText: "内容检测方式" })
      .getByRole("button", { name: /仅基础检测/ });
    const typo = page
      .locator(".arco-modal:visible")
      .filter({ hasText: "错别字" })
      .getByRole("button", { name: /^(继续|确认|确定|继续下一步|提交)$/ });
    const risk = page.getByText(/^正在为你检测风险内容/);
    for (let step = 0; step < 5; step++) {
      await dialog.or(detection).or(typo).or(risk).first().waitFor();
      await guard();
      if (await dialog.isVisible()) break;
      if (await risk.isVisible()) {
        await risk.waitFor({ state: "hidden", timeout: 180000 });
        continue;
      }
      const button = (await detection.isVisible()) ? detection : typo;
      await button.click();
      await button.waitFor({ state: "hidden" });
    }
    await dialog.waitFor();
    await guard();
    if (mode === "draft") {
      await dialog
        .getByRole("button", { name: /^(取消|关闭)$/ })
        .or(dialog.locator(".arco-modal-close-icon"))
        .first()
        .click();
    } else {
      const radio = dialog.getByRole("radio", {
        name: ai === "yes" ? "是" : "否",
        exact: true,
      });
      await chooseRadio(radio);
      const toggle = dialog.locator(".arco-switch");
      const scheduled = mode === "schedule";
      const hasTimer = (await toggle.count()) === 1;
      if (scheduled && !hasTimer) throw Error("该作品的提交设置未提供定时发布");
      if (
        hasTimer &&
        (await toggle.getAttribute("aria-checked")) !== String(scheduled)
      )
        await toggle.click();
      if (scheduled) {
        const values = scheduledAt.split(" ");
        const inputs = dialog.locator(
          ".arco-picker input,input.arco-picker-input",
        );
        if ((await inputs.count()) !== 2) throw Error("无法确认日期时间控件");
        for (let i = 0; i < 2; i++) {
          await setPicker(page, inputs.nth(i), values[i], i === 0);
        }
        if (
          (await inputs.nth(0).inputValue()) !== values[0] ||
          (await inputs.nth(1).inputValue()) !== values[1]
        )
          throw Error("定时回读不符");
      }
      if (
        !(await radio.isChecked()) ||
        (hasTimer &&
          (await toggle.getAttribute("aria-checked")) !== String(scheduled))
      )
        throw Error("发布设置回读不符");
      await guard();
      verifyEditor();
      await dialog
        .getByRole("button", { name: /^(确认发布|确认提交)$/ })
        .click();
    }
    const list = await context.newPage();
    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        if (mode === "draft") {
          const abandon = page
            .locator(".arco-modal:visible")
            .filter({ hasText: /确认放弃发布|是否放弃发布/ })
            .getByRole("button", { name: /^(确认放弃|放弃发布|确定|确认)$/ });
          if (await abandon.isVisible()) await abandon.click();
        }
        await list.goto(manage, {
          waitUntil: "domcontentloaded",
          timeout: 30000,
        });
        verify(manage, list.url());
        const evidence = await findInBook(list);
        if (verified(evidence))
          return {
            status: {
              draft: "drafted",
              publish: "submitted",
              schedule: "scheduled",
            }[mode],
            evidence: evidence.text,
          };
        await new Promise((resolve) => setTimeout(resolve, 800));
      }
      throw Error("章节列表未确认操作结果，请人工核对");
    } finally {
      await list.close();
    }
  }
  return {
    perform,
    saveSession: () => saveSession(context, sessionFile),
    listBooks: () => listBooks(page, origin),
    async bookOptions(channel, selection) {
      const { options } = await import("./catalog.js");
      return options(page, origin, channel, selection);
    },
    async listChapters(book, options) {
      const { listChapters } = await import("./online-chapters.js");
      return listChapters(page, origin, book, options);
    },
    async updateDraft(book, chapter, options) {
      const { updateDraft } = await import("./online-chapters.js");
      return updateDraft(page, origin, book, chapter, options);
    },
    async createBook(spec) {
      const existing = (await listBooks(page, origin)).find(
        (book) => book.title === spec.title,
      );
      if (existing)
        throw Error("当前账号已有同名作品，作品 ID 为 " + existing.id);
      return createBook(page, origin, spec);
    },
    async updateBook(id, spec) {
      const current = (await listBooks(page, origin)).find(
        (book) => book.id === id,
      );
      if (!current) throw Error("当前账号没有该作品，作品 ID 为 " + id);
      await updateBook(page, origin, id, spec);
      return current;
    },
    close: () => context.close(),
    async login(book) {
      await loginAccount(page, origin);
      if (book === undefined) return;
      const url = management(book);
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
      await page
        .getByText(/新建章节|创建章节/)
        .first()
        .waitFor();
      verify(url);
      await guard();
      return { evidence: "已打开目标作品章节管理页" };
    },
  };
}

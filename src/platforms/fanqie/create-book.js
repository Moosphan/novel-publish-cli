import { chooseCover, chooseTags, fields } from "./book-form.js";
import { activityCode, tagRows } from "./catalog-codes.js";
import { setActivity } from "./activities.js";

function verifyLocation(page, url) {
  const current = new URL(page.url());
  if (current.origin !== url.origin || current.pathname !== url.pathname)
    throw Error("作品表单地址不符，请核对作品和登录状态");
}

function parseReceipt(raw) {
  return JSON.parse(raw, (key, value, context) =>
    key === "book_id" && typeof value === "number" ? context.source : value,
  );
}

function requestBookId(request) {
  const raw = request.postData();
  if (!raw) return;
  try {
    return parseReceipt(raw)?.book_id;
  } catch {
    return new URLSearchParams(raw).get("book_id");
  }
}

async function submitOnce(page, url, button, id) {
  const path = id
    ? "/api/author/book/modify_book/v0/"
    : "/api/author/book/create/v0/";
  await button.click({ trial: true });
  verifyLocation(page, url);
  const warning = page
    .locator(
      ".name-warn-label:visible, .target-warn-label:visible, .cate-warn-label:visible, " +
        ".form-role-wran:visible, .textarea-warn-label:visible, .arco-form-item-status-error .arco-form-message:visible, " +
        ".arco-message-error:visible, .arco-message-info:visible",
    )
    .first();
  if (await warning.isVisible())
    throw Error("表单尚未提交，平台提示：" + (await warning.innerText()));
  const pending = new AbortController();
  const requests = new Set();
  const observe = (request) => {
    const endpoint = new URL(request.url());
    if (
      endpoint.origin === url.origin &&
      endpoint.pathname === path &&
      request.method() === "POST" &&
      request.frame() === page.mainFrame()
    )
      requests.add(request);
  };
  page.on("request", observe);
  try {
    const [response] = await Promise.all([
      Promise.race([
        page.waitForResponse((response) => requests.has(response.request()), {
          signal: pending.signal,
        }),
        warning.innerText({ signal: pending.signal }).then((message) => {
          throw Error("平台提示：" + message);
        }),
      ]),
      button.click(),
    ]);
    if (id && requestBookId(response.request()) !== id)
      throw Error("修改请求作品 ID 不符");
    if (!response.ok()) throw Error("HTTP " + response.status());
    const payload = parseReceipt(await response.text());
    if (String(payload?.code) !== "0")
      throw Error("平台返回错误码 " + payload?.code);
    const received = payload.data?.book_id;
    if (id) {
      if (received != null && received !== id)
        throw Error("修改回执作品 ID 不符");
      return id;
    }
    if (typeof received !== "string" || !/^[1-9]\d*$/.test(received))
      throw Error("响应缺少有效作品 ID");
    return received;
  } catch (error) {
    throw Error(
      (id ? "修改" : "建书") +
        "结果未确认，请核对作者后台，避免重复提交。" +
        error.message,
      { cause: error },
    );
  } finally {
    pending.abort();
    page.off("request", observe);
  }
}

async function fillFields(page, spec, retainOthers) {
  const expected = [];
  const edits = [];
  for (const [key, input] of Object.entries(fields(page))) {
    const value = spec[key];
    if (value === undefined && (!retainOthers || !(await input.isVisible())))
      continue;
    const before = await input.inputValue();
    expected.push([input, value ?? before]);
    if (value !== undefined && before !== value) {
      edits.push([input, value]);
    }
  }
  for (const [input, value] of edits) await input.fill(value);
  return {
    changed: edits.length > 0,
    verify: async () => {
      for (const [input, value] of expected)
        if ((await input.inputValue()) !== value)
          throw Error("作品字段回读不符");
    },
  };
}

export async function chooseRadio(radio) {
  const label = radio.locator("xpath=ancestor::label[1]");
  await radio.waitFor({ state: "attached" });
  if (!(await radio.isEnabled())) throw Error("请求的表单选项不可用");
  if (await label.count()) await label.click();
  else await radio.check();
}

async function chooseMode(page, requested) {
  const completed = requested === "completed";
  const radio = page.locator(
    'input[name=signPattern][value="' + (completed ? "1" : "0") + '"]',
  );
  const fixed = page
    .locator(".input-hint.text-form-item")
    .filter({ has: page.getByText("签约模式", { exact: true }) })
    .locator(".edit-name");
  await radio.or(fixed).waitFor({ state: "attached" });
  if (await fixed.isVisible()) {
    if (!completed || (await fixed.innerText()).trim() !== "完本模式")
      throw Error("当前账号的签约模式与指定模式不符");
    return async () => {
      if (
        !(await fixed.isVisible()) ||
        (await fixed.innerText()).trim() !== "完本模式"
      )
        throw Error("签约模式回读不符");
    };
  }
  await chooseRadio(radio);
  return async () => {
    if (!(await radio.isChecked())) throw Error("签约模式回读不符");
  };
}

export async function openCreateForm(page, origin) {
  const url = new URL("/main/writer/create", origin);
  await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 30000 });
  verifyLocation(page, url);
  const guide = page
    .locator(".arco-modal:visible")
    .filter({ hasText: "签约模式说明" })
    .getByRole("button", { name: "知道了", exact: true });
  await guide
    .or(fields(page).title)
    .first()
    .waitFor()
    .catch(() => {
      throw Error("无法打开创建作品表单，请核对账号或运行 login");
    });
  if (await guide.isVisible()) await guide.click();
  return url;
}

export async function createBook(page, origin, spec) {
  if (
    !["serial", "completed"].includes(spec.contractMode) ||
    !spec.title?.trim()
  )
    throw Error("建书需要书名和明确的签约模式");
  const url = await openCreateForm(page, origin);
  const verifyMode = await chooseMode(page, spec.contractMode);
  let channel;
  if (spec.channel) {
    if (!["male", "female"].includes(spec.channel)) throw Error("频道无效");
    channel = page
      .getByRole("radio", {
        name: spec.channel === "male" ? "男频" : "女频",
        exact: true,
      })
      .and(page.locator("input[name=pindao]"));
    await chooseRadio(channel);
  }
  const textFields = await fillFields(page, spec, false);
  const tags = await chooseTags(page, spec);
  const verifyCover = spec.cover && (await chooseCover(page, spec.cover));
  let activity = spec.activity;
  if (activity?.startsWith("act-")) {
    const names = await page
      .locator(".create-activity:visible .essay-activity-item-info-link-name")
      .allTextContents();
    const matches = names
      .map((s) => s.trim())
      .filter((name) => activityCode(name) === activity);
    if (matches.length !== 1) throw Error("找不到唯一的活动代号 " + activity);
    activity = matches[0];
  }
  const verifyActivity = await setActivity(page, activity);
  await textFields.verify();
  await tags.verify();
  if (verifyCover) await verifyCover();
  await verifyMode();
  if (channel && !(await channel.isChecked())) throw Error("频道回读不符");
  await verifyActivity();
  const button = page.getByRole("button", { name: "立即创建", exact: true });
  const id = await submitOnce(page, url, button);
  return { id, title: spec.title };
}

export async function updateBook(page, origin, id, spec) {
  if (typeof id !== "string" || !/^[1-9]\d*$/.test(id))
    throw Error("作品 ID 无效");
  if (
    !Object.keys(spec).length ||
    Object.keys(spec).some(
      (k) =>
        ![
          "protagonist",
          "protagonist2",
          "synopsis",
          "cover",
          "readingTags",
          "contentTags",
        ].includes(k),
    )
  )
    throw Error("仅可修改主角、简介、标签和封面");
  const url = new URL(
    "/main/writer/book-info/" +
      id +
      "?experienceInfo=&experienceLevel=0&isNewSign=1&type=1",
    origin,
  );
  await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 30000 });
  verifyLocation(page, url);
  await page.getByRole("button", { name: "修改", exact: true }).click();
  const button = page.getByRole("button", { name: "立即修改", exact: true });
  await button.waitFor();
  verifyLocation(page, url);
  const retained = tagRows.filter(({ key }) => spec[key] === undefined);
  const readRetained = () =>
    Promise.all(
      retained.map(({ row }) =>
        page.locator(row.split(" ")[0]).allTextContents(),
      ),
    );
  const tagsBefore = await readRetained();
  const tags = await chooseTags(page, spec, true);
  const textFields = await fillFields(page, spec, true);
  const verifyCover = spec.cover && (await chooseCover(page, spec.cover));
  await textFields.verify();
  if (verifyCover) await verifyCover();
  await tags.verify();
  if (JSON.stringify(await readRetained()) !== JSON.stringify(tagsBefore))
    throw Error("原有标签回读不符");
  verifyLocation(page, url);
  if (textFields.changed || verifyCover || tags.changed)
    await submitOnce(page, url, button, id);
  return { id };
}

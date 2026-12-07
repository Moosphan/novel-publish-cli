import { setTimeout as delay } from "node:timers/promises";

const managePath = "/main/writer/book-manage";
const pageSize = 50;

class LoginRequired extends Error {
  constructor() {
    super("当前会话无法访问作家后台，请运行 fanqie-publish-cli login");
  }
}

async function readPage(page, origin, index) {
  const url = new URL(page.url());
  if (url.origin !== origin || url.pathname.startsWith("/main/writer/login"))
    throw new LoginRequired();
  const endpoint = new URL("/api/author/book/book_list/v0/", origin);
  endpoint.search = new URLSearchParams({
    aid: "2503",
    app_name: "muye_novel",
    image_fmt_list: "270x480",
    page_index: String(index),
    page_count: String(pageSize),
  }).toString();
  const reply = await page.evaluate(async (url) => {
    const r = await fetch(url, {
      mode: "same-origin",
      credentials: "same-origin",
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
    return { status: r.status, text: await r.text() };
  }, endpoint.href);
  if ([0, 401, 403].includes(reply.status)) throw new LoginRequired();
  if (reply.status !== 200)
    throw Error("读取作品列表失败，HTTP " + reply.status);
  let payload;
  try {
    payload = JSON.parse(reply.text, (key, value, context) =>
      key === "book_id" && typeof value === "number" ? context.source : value,
    );
  } catch {
    throw Error("作品列表响应无法解析，请检查作家后台会话");
  }
  if (payload?.code !== 0) {
    if (/登录|登陆|log(?:ged)?\s*in|session/i.test(payload?.message ?? ""))
      throw new LoginRequired();
    throw Error(
      "作家后台未返回作品列表（code " +
        payload?.code +
        "），请在浏览器检查账号或运行 login",
    );
  }
  if (!Array.isArray(payload.data?.book_list)) throw Error("作品列表格式异常");
  return payload.data;
}

export async function loginAccount(page, origin) {
  await page.goto(origin + managePath, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  const deadline = Date.now() + 300000;
  do {
    try {
      await readPage(page, origin, 0);
      return;
    } catch (error) {
      // Signing in can replace the page while the account check is in flight.
      if (
        !(error instanceof LoginRequired) &&
        !/Execution context was destroyed/.test(error.message)
      )
        throw error;
    }
    await delay(2000);
  } while (Date.now() < deadline && !page.isClosed());
  throw Error("登录未完成，请重新运行 fanqie-publish-cli login");
}

export async function listBooks(page, origin) {
  await page.goto(origin + managePath, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  const books = new Map();
  for (let index = 0; ; index++) {
    const {
      book_list: rows,
      total_count: total,
      has_more,
    } = await readPage(page, origin, index);
    const more =
      has_more == null ? undefined : [true, 1, "1"].includes(has_more);
    if (has_more != null && ![true, false, 0, 1, "0", "1"].includes(has_more))
      throw Error("作品分页标记异常");
    for (const row of rows) {
      const id = row?.book_id;
      const title = row?.book_name;
      if (
        typeof id !== "string" ||
        !/^[1-9]\d*$/.test(id) ||
        typeof title !== "string" ||
        !title.trim()
      )
        throw Error("作品列表缺少有效书号或书名");
      if (books.has(id)) throw Error("作品分页重叠，请重新读取作品列表");
      books.set(id, { id, title });
    }
    const count = total == null ? null : Number(total);
    if (count !== null && (!Number.isSafeInteger(count) || count < books.size))
      throw Error("作品总数与列表不符");
    if (count === books.size && more !== true) break;
    if (
      more === false ||
      !rows.length ||
      (more !== true && count === null && rows.length < pageSize)
    ) {
      if (more === true || (count !== null && count !== books.size))
        throw Error("作品分页不完整");
      break;
    }
  }
  return [...books.values()];
}

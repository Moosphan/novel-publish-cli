const endpoints = {
  volumes: "/api/author/volume/volume_list/v1",
  chapters: "/api/author/chapter/chapter_list/v1",
  drafts: "/api/author/chapter/draft_list/v1",
  detail: "/api/author/edit_article/v0/",
  save: "/api/author/article/cover_article/v0/",
};

const statuses = new Map([
  ["1", ["published", "已发布"]],
  ["4", ["review", "审核中"]],
  ["5", ["review", "修改审核中"]],
  ["7", ["rejected", "审核不通过"]],
  ["10", ["scheduled", "待发布"]],
]);

function id(value, label) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value))
    throw Error(label + "无效");
  return value;
}

function assertIdentity(data, book, item, volume) {
  for (const [key, expected] of [
    ["book_id", book],
    ["item_id", item],
    ["volume_id", volume],
  ]) {
    if (expected != null && data?.[key] != null && data[key] !== expected)
      throw Error("后台响应中的 " + key + " 与请求不符");
  }
}

async function openManagement(page, origin, book) {
  id(book, "作品 ID");
  const url = origin + "/main/writer/chapter-manage/" + book;
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
}

// Keep the actual digit strings for 64-bit identifiers and version tokens.
async function request(
  page,
  origin,
  endpoint,
  params,
  { form, optional = false } = {},
) {
  const book = params.book_id || form?.book_id;
  const expectedPath = "/main/writer/chapter-manage/" + book;
  const query = { aid: "2503", app_name: "muye_novel", ...params };
  const url = new URL(endpoint, origin);
  url.search = new URLSearchParams(query).toString();
  const response = await page.evaluate(
    async ({ url, expectedPath, form }) => {
      // After loading book details the UI appends "&书名" to its route.
      const bookPath = location.pathname
        .replace(/\/$/, "")
        .split(/&|%26/i, 1)[0];
      if (location.origin !== new URL(url).origin || bookPath !== expectedPath)
        throw Error("当前页面与目标作品不符");
      const res = await fetch(url, {
        method: form ? "POST" : "GET",
        body: form ? new URLSearchParams(form) : undefined,
        credentials: "same-origin",
        mode: "same-origin",
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      });
      return { status: res.status, text: await res.text() };
    },
    { url: url.href, expectedPath, form: form && { ...query, ...form } },
  );
  if (optional && [403, 404].includes(response.status)) return null;
  if ([0, 401, 403].includes(response.status))
    throw Error("后台拒绝访问，请检查作品和登录状态");
  if (response.status !== 200)
    throw Error("后台接口返回 HTTP " + response.status);
  let payload;
  try {
    payload = JSON.parse(response.text, (key, value, context) =>
      (key.endsWith("_id") || key === "latest_version") &&
      typeof value === "number"
        ? context.source
        : value,
    );
  } catch {
    throw Error("后台响应无法解析，请检查登录状态");
  }
  if (payload?.code !== 0) {
    if (
      optional &&
      /无权限|没有权限|权限不足|不存在|不可查看|不可编辑|无法查看|不可修改|不支持修改/.test(
        payload?.message ?? "",
      )
    )
      return null;
    throw Error(
      "后台接口失败（code " + payload?.code + "）" + (payload?.message ?? ""),
    );
  }
  if (!payload.data || typeof payload.data !== "object")
    throw Error("后台响应缺少 data");
  assertIdentity(
    payload.data,
    book,
    params.item_id || form?.item_id,
    params.volume_id,
  );
  return payload.data;
}

async function readPages(
  page,
  origin,
  endpoint,
  params,
  key,
  forUpdate = false,
) {
  const result = [];
  const seen = new Set();
  let total = null;
  for (let index = 0; ; index++) {
    const data = await request(page, origin, endpoint, {
      ...params,
      page_index: index,
      page_count: 15,
    });
    if (forUpdate && String(data.book_status) === "3")
      throw Error("作品已下架，后台未开放草稿编辑");
    const rows = data[key];
    if (!Array.isArray(rows)) throw Error("章节列表缺少 " + key);
    if (data.total_count != null) {
      const count = Number(data.total_count);
      if (
        !/^\d+$/.test(String(data.total_count)) ||
        !Number.isSafeInteger(count) ||
        (total !== null && total !== count)
      )
        throw Error("章节分页总数异常或已变化");
      total = count;
    }
    for (const row of rows) {
      assertIdentity(row, params.book_id, null, params.volume_id);
      const item = id(row?.item_id, "章节 ID");
      if (seen.has(item)) throw Error("章节分页中出现重复 ID，请重新读取");
      seen.add(item);
      result.push(row);
    }
    if (
      total !== null &&
      (result.length > total || (!rows.length && result.length < total))
    )
      throw Error("章节分页不完整");
    if (!rows.length || total === result.length) return result;
  }
}

function heading(text) {
  if (typeof text !== "string") throw Error("后台章节标题数据异常");
  const match = /^(第\s*(\d+)\s*章\s*)([\s\S]*)$/.exec(text.trim());
  const number = match && Number(match[2]);
  return Number.isSafeInteger(number) && number > 0
    ? { number, title: match[3], prefix: match[1] }
    : { number: null, title: text.trim(), prefix: "" };
}

function minute(value) {
  if (value == null || value === "" || Number(value) === 0) return null;
  if (!/^\d{1,11}$/.test(String(value))) throw Error("后台排期时间格式异常");
  return new Date((Number(value) + 8 * 3600) * 1000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");
}

async function inventory(page, origin, book, forUpdate = false) {
  const { volume_list: volumes } = await request(
    page,
    origin,
    endpoints.volumes,
    { book_id: book },
  );
  if (!Array.isArray(volumes)) throw Error("缺少作品分卷列表");
  const names = new Map();
  for (const vol of volumes) {
    assertIdentity(vol, book);
    const key = id(vol?.volume_id, "分卷 ID");
    if (names.has(key)) throw Error("作品分卷 ID 重复");
    names.set(key, vol.volume_name);
  }
  const records = new Map();
  function add(row, draft, volume) {
    if (records.has(row.item_id))
      throw Error("分卷或草稿箱中出现重复章节 ID，请重新读取");
    const { number, title } = heading(draft ? (row.title ?? "") : row.title);
    const [status, statusLabel] = draft
      ? ["draft", "草稿"]
      : (statuses.get(String(row.display_status)) ?? [
          "unknown",
          "未知状态 " + (row.display_status ?? ""),
        ]);
    records.set(row.item_id, {
      id: row.item_id,
      number,
      title,
      status,
      statusLabel,
      scheduledAt:
        draft || ["1", "5"].includes(String(row.display_status))
          ? null
          : minute(row.timer_time),
      ...(volume ? { volume } : {}),
    });
  }
  // The backend serves pages per volume. Empty volume lists use the same
  // unfiltered request as the UI's “全部” option.
  for (const vol of volumes.length ? volumes : [null]) {
    const rows = await readPages(
      page,
      origin,
      endpoints.chapters,
      {
        book_id: book,
        status: 0,
        sort: "",
        must_have_correction_feedback: 0,
        need_correction_feedback_num: 0,
        ...(vol && { volume_id: vol.volume_id }),
      },
      "item_list",
    );
    if (vol?.item_count != null && Number(vol.item_count) !== rows.length)
      throw Error("分卷章节总数与分页结果不符，请重新读取");
    for (const row of rows)
      add(row, false, vol?.volume_name || row.volume_name);
  }
  for (const row of await readPages(
    page,
    origin,
    endpoints.drafts,
    { book_id: book },
    "draft_list",
    forUpdate,
  ))
    add(row, true, row.volume_name || names.get(row.volume_id));
  return [...records.values()];
}

async function detail(page, origin, book, record, optional) {
  const data = await request(
    page,
    origin,
    endpoints.detail,
    { book_id: book, item_id: record.id, from_source: 0 },
    { optional },
  );
  if (!data) return null;
  assertIdentity(data.column_data, book);
  if (typeof data.content !== "string") return null;
  const parsed = heading(
    record.status === "draft" ? (data.title ?? "") : data.title,
  );
  if (record.title !== parsed.title || record.number !== parsed.number)
    throw Error("章节标题或章号已变化，请重新读取");
  // A template is inert, even when the manuscript contains embedded media.
  // Unsupported rich content cannot be losslessly compared to a text file.
  const body = await page.evaluate((html) => {
    const template = document.createElement("template");
    template.innerHTML = html;
    const nodes = Array.from(template.content.childNodes);
    if (nodes.every((node) => node.nodeType === Node.TEXT_NODE))
      return template.content.textContent.replace(/\r\n?/g, "\n");
    const lines = [];
    for (const node of nodes) {
      if (node.nodeType === Node.TEXT_NODE && !node.textContent.trim())
        continue;
      if (node.nodeName !== "P") return null;
      let line = "";
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) line += child.textContent;
        else if (child.nodeName === "BR") line += "\n";
        else return null;
      }
      lines.push(line === "\n" ? "" : line);
    }
    if (lines.at(-1) === "") lines.pop(); // editor's trailing empty paragraph
    return lines.join("\n");
  }, data.content);
  return { data, body, prefix: parsed.prefix };
}

export async function listChapters(
  page,
  origin,
  book,
  { includeBody = false, bodyFor } = {},
) {
  await openManagement(page, origin, book);
  const records = await inventory(page, origin, book);
  let candidates = includeBody ? records : [];
  if (bodyFor !== undefined) {
    const byNumber = Map.groupBy(records, (record) => record.number);
    candidates = [];
    for (const local of bodyFor) {
      const matches = byNumber.get(local.number);
      if (
        local.number != null &&
        matches?.length === 1 &&
        matches[0].title === local.title
      )
        candidates.push(matches[0]);
    }
  }
  if (candidates.length) {
    let unavailable = false;
    for (const record of new Set(candidates)) {
      const read = await detail(page, origin, book, record, true);
      if (typeof read?.body === "string") record.body = read.body;
      else unavailable = true;
    }
    // Distinguish inaccessible individual manuscripts from an expired session.
    if (unavailable)
      await request(page, origin, endpoints.volumes, { book_id: book });
  }
  return records;
}

function matchDraft(records, number) {
  const matches = records.filter((record) => record.number === number);
  if (matches.length !== 1 || matches[0].status !== "draft")
    throw Error("该章号未唯一匹配到可更新的草稿，或章节已经提交");
  return matches[0];
}

async function draftSnapshot(page, origin, book, number, forUpdate = false) {
  const record = matchDraft(
    await inventory(page, origin, book, forUpdate),
    number,
  );
  const read = await detail(page, origin, book, record, false);
  if (!read || typeof read.body !== "string")
    throw Error("草稿正文无法完整回读");
  const { data } = read;
  if (
    ![0, "0"].includes(data.publish_status) ||
    Number(data.timer_status ?? 0) !== 0 ||
    statuses.has(String(data.display_status))
  )
    throw Error("详情状态已变化或无法确认为未发布草稿");
  return { ...read, record };
}

export async function updateDraft(
  page,
  origin,
  book,
  chapter,
  { confirm = false } = {},
) {
  const { number, title, body } = chapter;
  if (
    !Number.isSafeInteger(number) ||
    number < 1 ||
    typeof title !== "string" ||
    !title.trim() ||
    typeof body !== "string" ||
    !body.trim() ||
    /[\r\n]/.test(title)
  )
    throw Error("缺少有效章号、标题或正文");
  await openManagement(page, origin, book);
  const first = await draftSnapshot(
    page,
    origin,
    book,
    number,
    confirm === true,
  );
  const receipt = {
    id: first.record.id,
    before: { number, title: first.record.title, body: first.body },
    after: { number, title, body },
  };
  if (confirm !== true) return { status: "preview", ...receipt };
  if (first.body === body && first.record.title === title)
    return { status: "unchanged", ...receipt };
  const current = await draftSnapshot(page, origin, book, number, true);
  const data = current.data;
  if (
    first.record.id !== current.record.id ||
    first.data.title !== data.title ||
    first.data.content !== data.content ||
    first.data.latest_version !== data.latest_version ||
    first.data.volume_id !== data.volume_id
  )
    throw Error("草稿在保存前发生变化，请重新预览");
  if (
    typeof data.latest_version !== "string" ||
    !/^\d+$/.test(data.latest_version)
  )
    throw Error("缺少可核对的草稿版本，无法保存");
  const volume = data.volume_data?.find(
    (vol) => vol.volume_id === data.volume_id,
  );
  if (!volume?.volume_name || !data.volume_id)
    throw Error("无法核对草稿所属分卷");
  const escape = (line) =>
    line
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const form = {
    book_id: book,
    item_id: receipt.id,
    item_version: data.latest_version,
    title: current.prefix + title,
    content:
      body === current.body
        ? data.content
        : body
            .split("\n")
            .map((line) => "<p>" + escape(line) + "</p>")
            .join("") + "<p></p>",
    volume_id: data.volume_id,
    volume_name: volume.volume_name,
  };
  try {
    await request(page, origin, endpoints.save, {}, { form });
    const saved = await draftSnapshot(page, origin, book, number);
    if (
      saved.record.id !== receipt.id ||
      saved.body !== body ||
      saved.record.title !== title
    )
      throw Error("原草稿 ID、标题或正文与预期不符");
  } catch (error) {
    throw Error("草稿保存未确认，请先核对后台：" + error.message);
  }
  return { status: "updated", ...receipt };
}

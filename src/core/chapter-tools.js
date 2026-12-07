function publicChapter(chapter) {
  const { body, ...description } = chapter;
  return description;
}

export function chapterDiff(local, online) {
  const byNumber = Map.groupBy(
    online.filter((c) => c.number != null),
    (c) => c.number,
  );
  const unnumbered = Map.groupBy(
    online.filter((c) => c.number == null),
    (c) => c.title,
  );
  const compared = new Set();
  const results = local.map((chapter) => {
    const candidates = byNumber.get(chapter.number) ?? [];
    for (const candidate of candidates) compared.add(candidate);
    const row = {
      number: chapter.number,
      title: chapter.title,
      source: chapter.source,
    };
    if (!candidates.length) {
      const matches = unnumbered.get(chapter.title) ?? [];
      for (const candidate of matches) compared.add(candidate);
      if (matches.length)
        return {
          ...row,
          result: "numberUnverified",
          candidates: matches.map(publicChapter),
        };
      return { ...row, result: "localOnly" };
    }
    if (candidates.length !== 1)
      return {
        ...row,
        result: "ambiguous",
        candidates: candidates.map(publicChapter),
      };
    const remote = candidates[0];
    let result = "bodyUnavailable";
    if (chapter.title !== remote.title) result = "titleConflict";
    else if (typeof remote.body === "string") {
      result =
        remote.body.replace(/\r\n?/g, "\n") === chapter.body
          ? "same"
          : "contentChanged";
    }
    return { ...row, result, online: publicChapter(remote) };
  });
  for (const row of online) {
    if (!compared.has(row))
      results.push({
        number: row.number,
        title: row.title,
        result: "remoteOnly",
        online: publicChapter(row),
      });
  }
  return results;
}

const dayMs = 86400000;

export function scheduleCalendar(
  online,
  planned,
  { from, days = 14, now = Date.now() } = {},
) {
  const first = from ?? new Date(now + 8 * 3600000).toISOString().slice(0, 10);
  const start = Date.parse(first + "T00:00:00Z");
  if (
    !/^\d{4}-\d\d-\d\d$/.test(first) ||
    !Number.isFinite(start) ||
    new Date(start).toISOString().slice(0, 10) !== first
  )
    throw Error("--from 需要有效的北京时间日期 YYYY-MM-DD");
  if (!Number.isInteger(days) || days < 1 || days > 366)
    throw Error("--days 需介于 1 到 366 天");
  const calendar = Array.from({ length: days }, (_, i) => ({
    date: new Date(start + i * dayMs).toISOString().slice(0, 10),
    entries: [],
    conflicts: [],
    gap: true,
  }));
  const byDate = new Map(calendar.map((d) => [d.date, d]));
  const unknownTimes = [];
  function add(entry) {
    const day = byDate.get(entry.scheduledAt.slice(0, 10));
    if (day) day.entries.push(entry);
  }
  for (const row of online) {
    if (!row.scheduledAt) {
      if (row.status === "scheduled") unknownTimes.push(publicChapter(row));
      continue;
    }
    add({
      source: "online",
      id: row.id,
      number: row.number,
      title: row.title,
      scheduledAt: row.scheduledAt,
      status: row.status,
    });
  }
  for (const row of planned) {
    if (!row.scheduledAt) continue;
    const existing = byDate
      .get(row.scheduledAt.slice(0, 10))
      ?.entries.filter(
        (entry) =>
          entry.source === "online" &&
          entry.number === row.number &&
          entry.title === row.title &&
          entry.scheduledAt === row.scheduledAt,
      );
    if (existing?.length === 1) {
      existing[0].source = "both";
      existing[0].jobStatus = row.status;
    } else {
      add({
        source: "plan",
        number: row.number,
        title: row.title,
        scheduledAt: row.scheduledAt,
        jobStatus: row.status,
      });
    }
  }
  for (const day of calendar) {
    day.entries.sort(
      (a, b) =>
        a.scheduledAt.localeCompare(b.scheduledAt) ||
        (a.number ?? Infinity) - (b.number ?? Infinity),
    );
    day.gap = !day.entries.length;
    for (const [at, entries] of Map.groupBy(
      day.entries,
      (e) => e.scheduledAt,
    )) {
      if (entries.length > 1) day.conflicts.push(at.slice(11));
    }
  }
  return { timezone: "Asia/Shanghai", days: calendar, unknownTimes };
}

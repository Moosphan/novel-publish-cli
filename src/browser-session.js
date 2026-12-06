import { randomUUID } from "node:crypto";
import { readFile, writeFile, rename, rm } from "node:fs/promises";

export async function restoreSession(context, file) {
  if (!file) return;
  let state;
  try {
    state = JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const current = await context.cookies();
  const missing = state.cookies.filter(
    (cookie) =>
      (cookie.expires === -1 || cookie.expires > Date.now() / 1000) &&
      !current.some(
        (entry) =>
          entry.name === cookie.name &&
          entry.domain === cookie.domain &&
          entry.path === cookie.path,
      ),
  );
  await context.addCookies(missing);
  await context.addInitScript((origins) => {
    const saved = origins.find((entry) => entry.origin === location.origin);
    for (const item of saved?.localStorage || []) {
      if (localStorage.getItem(item.name) === null)
        localStorage.setItem(item.name, item.value);
    }
  }, state.origins);
}

export async function saveSession(context, file) {
  if (!file) return;
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, JSON.stringify(await context.storageState()), {
      flag: "wx",
      mode: 0o600,
    });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

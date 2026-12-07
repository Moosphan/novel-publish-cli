import { readFile } from "node:fs/promises";
import { saveJson } from "../../core/storage.js";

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
  await saveJson(file, await context.storageState());
}

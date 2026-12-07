import { randomUUID } from "node:crypto";
import { link, rename, unlink, writeFile } from "node:fs/promises";
import lockfile from "proper-lockfile";

// Create uses a hard link so a concurrent writer cannot overwrite a new job.
// Replace uses a same-directory rename so readers always see a complete file.
export async function saveJson(path, value, create = false) {
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    if (create) await link(temporary, path);
    else await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

export async function locked(path, operation) {
  const release = await lockfile.lock(path, { realpath: false, stale: 60_000 });
  try {
    return await operation();
  } finally {
    await release();
  }
}

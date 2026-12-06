import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import lockfile from "proper-lockfile";

export const profileCommandSpecs = {
  "account list": ["json"],
  "account current": ["json"],
  "account use": ["json"],
  "account rename": ["json"],
  "books current": ["json"],
  "books use": ["headless", "json"],
};

const defaultAccount = "default";
const validName = /^[\p{L}\p{N}][\p{L}\p{N}\p{M} _.\-]{0,63}$/u;

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function validBook(book) {
  return (
    book === null ||
    (typeof book?.id === "string" &&
      /^[1-9]\d*$/.test(book.id) &&
      typeof book.title === "string" &&
      !!book.title.trim())
  );
}

async function readState(file, initialize) {
  let raw;
  try {
    raw = await readFile(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return (
      (initialize && (await initialize())) || {
        account: defaultAccount,
        accounts: [{ name: defaultAccount, currentBook: null }],
      }
    );
  }
  const state = JSON.parse(raw);
  if (
    !Array.isArray(state?.accounts) ||
    !state.accounts.every(
      (entry) =>
        typeof entry?.name === "string" &&
        validName.test(entry.name) &&
        validBook(entry.currentBook) &&
        (entry.profile === undefined ||
          (typeof entry.profile === "string" &&
            resolve(entry.profile) === entry.profile)) &&
        (entry.browserChannel === undefined ||
          ["chromium", "chrome", "msedge"].includes(entry.browserChannel)),
    ) ||
    new Set(state.accounts.map((entry) => entry.name)).size !==
      state.accounts.length ||
    !state.accounts.some(({ name }) => name === state.account)
  )
    throw Error("账号配置文件格式错误，请检查 " + file);
  return state;
}

// The global registry owns account selection. Legacy profiles keep their paths so
// existing cookies and publishing jobs remain usable without copying a live DB.
export async function getProfileContext(settings) {
  const home = resolve(
    settings.accountsHome || join(homedir(), ".fanqie-publish-cli"),
  );
  const dir = join(home, "accounts", digest(settings.origin));
  const profileStateFile = join(dir, "accounts.json");
  const defaultProfile =
    settings.origin === "https://fanqienovel.com"
      ? join(home, "browser")
      : join(dir, "default", "browser");
  const state = await changeState(
    profileStateFile,
    (state) => {
      for (const entry of state.accounts) {
        entry.profile ??=
          entry.name === defaultAccount
            ? defaultProfile
            : join(dir, digest(entry.name), "browser");
      }
      return state;
    },
    async () => {
      const legacyHome = dirname(settings.profile);
      const legacyDir = join(legacyHome, "accounts", digest(settings.origin));
      const legacyStateFile = join(legacyDir, "accounts.json");
      const legacy = await readState(legacyStateFile);
      const legacyRegistryExists = await stat(legacyStateFile).then(
        () => true,
        (error) => {
          if (error.code === "ENOENT") return false;
          throw error;
        },
      );
      const legacyBrowserExists = await stat(settings.profile).then(
        () => true,
        (error) => {
          if (error.code === "ENOENT") return false;
          throw error;
        },
      );
      const legacyDefaultProfile =
        legacyRegistryExists || legacyBrowserExists
          ? settings.profile
          : defaultProfile;
      for (const entry of legacy.accounts) {
        entry.profile ??=
          entry.name === defaultAccount
            ? legacyDefaultProfile
            : join(legacyDir, digest(entry.name), basename(settings.profile));
      }
      return legacy;
    },
  );
  const entry = state.accounts.find(({ name }) => name === state.account);
  const channel = settings.channel ?? entry.browserChannel;
  return {
    ...settings,
    channel: channel === "chromium" ? undefined : channel,
    profile: entry.profile,
    sessionFile: entry.profile + ".session.json",
    account: state.account,
    currentBook: entry.currentBook,
    profileStateFile,
  };
}

export async function rememberBrowserChannel(config) {
  if (!config.profileStateFile) return;
  await changeState(config.profileStateFile, (state) => {
    const entry = state.accounts.find(
      (entry) => entry.profile === config.profile,
    );
    if (entry) entry.browserChannel = config.channel || "chromium";
  });
}

async function changeState(file, change, initialState) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const release = await lockfile.lock(file, {
    realpath: false,
    retries: { retries: 20, minTimeout: 15, maxTimeout: 200 },
  });
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    const state = await readState(file, initialState);
    const result = change(state);
    await writeFile(temp, JSON.stringify(state, null, 2) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    await rename(temp, file);
    return result;
  } finally {
    try {
      await rm(temp, { force: true });
    } finally {
      await release();
    }
  }
}

function bookFromList(books, target) {
  const byId = books.find(({ id }) => id === target);
  if (byId) return byId;
  const matches = books.filter(({ title }) => title === target);
  if (matches.length > 1) throw Error("当前账号有多本同名作品，请使用作品 ID");
  if (!matches.length) throw Error("当前账号没有该作品：" + target);
  return matches[0];
}

export async function runProfileCommand(cmd, value, config, listBooks) {
  const { profileStateFile, account, currentBook } = config;
  if (cmd === "account list") return readState(profileStateFile);
  if (cmd === "account current" || cmd === "books current")
    return { account, currentBook };
  if (cmd === "account use" || cmd === "account rename") {
    const name = value?.normalize("NFC");
    if (!name || name.trim() !== name || !validName.test(name))
      throw Error(
        "账号别名需以文字或数字开头，最多 64 字，可包含空格、点、下划线和短横线",
      );
    return changeState(profileStateFile, (state) => {
      if (cmd === "account rename") {
        if (state.account !== account)
          throw Error("操作期间已切换账号，请重试");
        if (
          name !== account &&
          state.accounts.some((entry) => entry.name === name)
        )
          throw Error("账号别名已存在：" + name);
        const entry = state.accounts.find((entry) => entry.name === account);
        entry.name = name;
        state.account = name;
        return { account: name, currentBook: entry.currentBook };
      }
      let entry = state.accounts.find((item) => item.name === name);
      if (!entry) {
        entry = {
          name,
          currentBook: null,
          profile: join(dirname(profileStateFile), randomUUID(), "browser"),
        };
        state.accounts.push(entry);
      }
      state.account = name;
      return { account: name, currentBook: entry.currentBook };
    });
  }
  if (cmd === "books use") {
    if (!value?.trim()) throw Error("请提供作品 ID 或完整书名");
    const book = bookFromList(await listBooks(), value);
    return changeState(profileStateFile, (state) => {
      if (state.account !== account)
        throw Error("读取作品期间已切换账号，请重新选择作品");
      state.accounts.find((entry) => entry.name === account).currentBook = book;
      return { account, currentBook: book };
    });
  }
  return null;
}

function bookLabel(book) {
  return book ? "《" + book.title + "》（" + book.id + "）" : "未选择";
}

export function formatProfileResult(cmd, result) {
  if (cmd === "account list") {
    return result.accounts
      .map(
        ({ name, currentBook }) =>
          (name === result.account ? "* " : "  ") +
          "本地账号别名 " +
          name +
          "　当前作品 " +
          bookLabel(currentBook),
      )
      .join("\n");
  }
  return (
    "本地账号别名 " +
    result.account +
    "　当前作品 " +
    bookLabel(result.currentBook)
  );
}

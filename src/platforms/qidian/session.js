import { chromium, request } from 'playwright';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir, readFile } from 'node:fs/promises';
import { saveJson } from '../../core/storage.js';
export { saveJson as atomicWrite } from '../../core/storage.js';

const origin = 'https://write.qq.com';

export function accountDir(account) {
  if (!/^[\p{L}\p{N}_-]{1,60}$/u.test(account)) throw Error('账号别名只支持文字、数字、下划线和短横线');
  return join(process.env.QIDIAN_HOME || join(homedir(), '.qidian-publish-cli'), account);
}

export async function login(account) {
  const dir = accountDir(account);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const browser = await chromium.launch({ headless: false, channel: process.env.QIDIAN_BROWSER_CHANNEL || undefined });
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(origin + '/portal/dashboard/books', { waitUntil: 'domcontentloaded' });
    const deadline = Date.now() + 300000;
    while (Date.now() < deadline && !page.isClosed()) {
      const token = (await ctx.cookies(origin)).find(c => c.name === 'pubtoken')?.value;
      if (token) {
        const client = transport(ctx.request, token);
        try {
          await client.get('desk/book/getNovelsV2');
        } catch (error) {
          if (error.code !== 4001) throw error;
          await page.waitForTimeout(1500);
          continue;
        }
        await saveJson(join(dir, 'session.json'), { cookies: await ctx.cookies(origin), origins: [] });
        return { account, loggedIn: true };
      }
      await page.waitForTimeout(1000);
    }
    throw Error('登录尚未完成，请重新运行 login');
  } finally {
    await browser.close();
  }
}

export function transport(api, token) {
  async function send(method, path, fields, json = false) {
    const url = origin + '/ccauthorweb/' + path;
    const res = await api.fetch(url, {
      method, timeout: 30000, maxRedirects: 0, maxRetries: 0,
      headers: { 'X-TOKEN': token, 'X-Requested-With': 'XMLHttpRequest', Referer: origin + '/portal/dashboard/books', Origin: origin },
      ...(method === 'GET' ? { params: fields } : json ? { data: fields } : { form: fields })
    });
    try {
      if (!res.ok()) throw Error('阅文后台 HTTP ' + res.status() + '，请检查登录状态');
      const data = JSON.parse(await res.text(), (key, value, context) =>
        typeof value === 'number' && !Number.isSafeInteger(value) && /^\d+$/.test(context?.source) ? context.source : value);
      if (![2000, 1000000].includes(Number(data.returnCode))) {
        const err = Error(data.returnMsg || data.info || '后台拒绝操作');
        err.code = Number(data.returnCode);
        throw err;
      }
      return data.result;
    } finally {
      await res.dispose();
    }
  }
  return {
    get: (path, params = {}) => send('GET', path, params),
    post: (path, fields, json = false) => json ? send('POST', path, fields, true) : send('POST', path, { ...fields, _token: token })
  };
}

export async function online(account, callback) {
  let state;
  try {
    state = JSON.parse(await readFile(join(accountDir(account), 'session.json'), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') throw Error('请先运行 login --account ' + account);
    throw e;
  }
  const token = state.cookies.find(c => c.name === 'pubtoken' &&
    ('write.qq.com' === c.domain.replace(/^\./, '') || (c.domain.startsWith('.') && 'write.qq.com'.endsWith(c.domain))))?.value;
  if (!token) throw Error('会话缺少作家专区登录凭据，请重新登录');
  const api = await request.newContext({ storageState: state });
  try {
    return await callback(transport(api, token));
  } finally {
    await api.dispose();
  }
}

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { saveJson } from '../../core/storage.js';
export { locked } from '../../core/storage.js';
import { importChapters, scheduleTimes } from '../../core/manuscript.js';
import { accountDir } from './session.js';
import { id, volumes, books, draftFields, publishFields, beijingMinute } from './platform.js';

function digest(job) {
  const inputs = [job.version, job.account, job.book, job.volume, job.mode,
    job.chapters.map(c => [c.number, c.title, c.body, c.at, c.draftId])];
  return createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
}

export async function plan(input, flags) {
  const { mode = 'draft', account = 'default', date, times } = flags;
  if (!['draft', 'publish', 'schedule'].includes(mode)) throw Error('mode 应为 draft、publish 或 schedule');
  if (mode !== 'schedule' && (date || times)) throw Error('排期需指定 --mode schedule');
  accountDir(account);
  const book = id(flags.book, '作品');
  const volume = flags.volume === '0' ? '0' : id(flags.volume, '分卷');
  const from = flags.from ? Number(id(flags.from, '起始章')) : 1;
  const to = flags.to ? Number(id(flags.to, '结束章')) : Infinity;
  const rows = (await importChapters(input)).filter(c => c.number >= from && c.number <= to);
  if (!rows.length) throw Error('所选范围没有章节');
  const draftId = flags['draft-id'] ? id(flags['draft-id'], '草稿') : null;
  if (draftId && (rows.length !== 1 || mode === 'draft'))
    throw Error('--draft-id 用于单章发布或定时发布，请通过 --from/--to 选择一章');
  const slots = mode === 'schedule' ? scheduleTimes(rows.length, date, times) : [];
  const chapters = rows.map((c, i) => {
    const title = '第' + c.number + '章 ' + c.title;
    if (title.length > 35) throw Error('标题超过 35 个字符：' + title);
    return { ...c, title, at: slots[i] || null, draftId, ...(draftId ? { ccid: draftId } : {}), state: 'pending' };
  });
  const job = { version: 1, account, book, volume, mode, chapters };
  job.hash = digest(job);
  return job;
}

export function createJob(path, job) {
  return saveJson(path, job, true);
}

export async function loadJob(path) {
  const job = JSON.parse(await readFile(path, 'utf8'));
  if (job.version !== 1 || !job.chapters?.length || job.hash !== digest(job))
    throw Error('任务内容已改变，请重新生成计划');
  return job;
}

export function summary(job) {
  return { account: job.account, book: job.book, volume: job.volume, mode: job.mode,
    chapters: job.chapters.map(({ number, title, at, state, ccid, platformStatus }) =>
      ({ number, title, at, state, ccid, platformStatus })) };
}

// 阅文回读时会去掉空行，并给段首添加全角缩进。
function paragraphs(text) {
  return text?.split(/\r\n?|\n/).map(line => line.trim().replace(/(?<=\d) +(?=\p{Script=Han})/gu, '')).filter(Boolean).join('\n');
}

async function readChapter(api, job, ch) {
  const data = await api.get('desk/chapter/getChapter', { CBID: job.book, CCID: ch.ccid });
  const r = data?.chapter;
  if (!r || String(r.CCID) !== ch.ccid || String(r.CBID) !== job.book || String(r.CVID) !== job.volume ||
      r.chaptertitle !== ch.title || paragraphs(r.content) !== paragraphs(ch.body))
    throw Error('回读的作品、分卷、章节或正文不一致，请在后台核对：' + ch.title);
  return r;
}

function accepted(job, ch, remote) {
  const status = String(remote.status);
  if (job.mode === 'schedule') return status === '5' && beijingMinute(remote.publishtime) === ch.at;
  if (job.mode === 'publish') return ['2', '3'].includes(status);
  return status === '1';
}

export async function execute(api, job, persist, retry = false) {
  const book = (await books(api)).find(b => b.book === job.book);
  if (!book) throw Error('当前账号未找到该作品');
  const all = await volumes(api, job.book);
  const volume = all.find(v => String(v.CVID) === job.volume);
  if (String(volume?.isvip) !== '-1' || (volume.chapters != null && !Array.isArray(volume.chapters)) || String(volume.volumesort) === '-10')
    throw Error('请选择 chapters list 中可写的公众正文卷');
  const existing = all.flatMap(v => (v.chapters || []).map(c => ({ ...c, volume: String(v.CVID) })));
  for (const ch of job.chapters) {
    if (ch.state === 'done') continue;
    const matches = existing.filter(r => r.chaptertitle === ch.title);
    if (ch.draftId && ch.ccid !== ch.draftId) throw Error('指定草稿 ID 已改变');
    if (!ch.draftId && ch.state === 'pending' && matches.length) throw Error('后台已有同名章节：' + ch.title);
    if (!ch.ccid && ch.state === 'saving') {
      if (matches.length === 1 && matches[0].volume === job.volume) ch.ccid = id(matches[0].CCID, '章节');
      else if (matches.length || !retry) throw Error('上次存稿结果待核对：' + ch.title);
    }
    const assertFuture = () => {
      if (ch.at && Date.parse(ch.at.replace(' ', 'T') + ':00+08:00') <= Date.now())
        throw Error('排期已过，请重新安排：' + ch.title);
    };
    if (!ch.ccid) {
      assertFuture();
      ch.state = 'saving';
      await persist();
      const saved = await api.post('desk/chapter/saveChapter', draftFields(job, ch));
      ch.ccid = id(saved?.CCID ?? saved?.CID, '草稿返回章节');
      ch.state = 'drafted';
      await persist();
    }
    let remote = await readChapter(api, job, ch);
    if (ch.draftId && ch.state === 'pending' && String(remote.status) !== '1')
      throw Error('指定的章节已不是待发布草稿');
    if (!accepted(job, ch, remote)) {
      if (job.mode === 'draft' || String(remote.status) !== '1')
        throw Error('后台状态与计划不符，请核对：' + ch.title);
      if (ch.state === 'submitting' && !retry)
        throw Error('上次提交结果待核对：' + ch.title);
      assertFuture();
      const fields = publishFields(job, ch, book.title, remote);
      await api.post('desk/chapter/surePubChapter', { CBID: job.book, CCID: ch.ccid,
        chapterContent: ch.body, chaptertype: fields.chaptertype, vipflag: fields.vipflag });
      ch.state = 'submitting';
      await persist();
      await api.post('desk/chapter/publishChapter', fields);
      remote = await readChapter(api, job, ch);
      if (!accepted(job, ch, remote)) throw Error('发布回读尚未匹配，请核对：' + ch.title);
    }
    ch.state = 'done';
    ch.platformStatus = String(remote.status);
    await persist();
  }
  return summary(job);
}

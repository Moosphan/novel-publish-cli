import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { plan, createJob, loadJob, execute } from '../src/platforms/qidian/jobs.js';
import { createBook, beijingMinute } from '../src/platforms/qidian/platform.js';
import { transport } from '../src/platforms/qidian/session.js';

const input = new URL('../examples/chapters/', import.meta.url).pathname;
const settings = { book: '123', volume: '456', to: '1' };
function mock() {
  const rows = [], writes = [];
  const api = {
    async get(path, params) {
      switch (path) {
        case 'desk/book/getNovelsV2': return { novelList: [{ CBID: '123', title: '示例书' }] };
        case 'desk/chapter/getVolumeChapters': return { volumes: [{ CVID: '456', isvip: '-1', chapters: rows }] };
        case 'desk/chapter/getChapter': return { chapter: rows.find(c => c.CCID === params.CCID) };
        default: throw Error(path);
      }
    },
    async post(path, fields) {
      writes.push(path);
      if (path.endsWith('/saveChapter')) {
        assert.equal(fields.chapterTypeSelect, '-1');
        const row = { ...fields, CVID: fields.CVIDSelect, CCID: '9007199254740993' };
        rows.push(row);
        return row;
      }
      if (path.endsWith('/surePubChapter')) return {};
      if (path.endsWith('/publishChapter')) {
        assert.equal(fields.vipflag, '-1');
        const row = rows.find(c => c.CCID === fields.CCID);
        Object.assign(row, fields);
        return row;
      }
      throw Error(path);
    }
  };
  return { api, rows, writes };
}

for (const [mode, status] of [['draft', '1'], ['publish', '2'], ['schedule', '5']]) {
  test(mode + ' 核对后台状态，重复运行保留结果', async () => {
    const time = mode === 'schedule' ? { date: '2099-01-01', times: '08:00' } : {};
    const job = await plan(input, { ...settings, mode, ...time });
    const { api, rows, writes } = mock();
    await execute(api, job, async () => {});
    assert.equal(job.chapters[0].platformStatus, status);
    if (mode === 'schedule') assert.equal(rows[0].publishtime, '2099-01-01 08:00');
    const calls = writes.length;
    await execute(api, job, async () => {});
    assert.equal(writes.length, calls);
  });
}

test('发布响应丢失后按 ID 恢复，避免第二次提交', async () => {
  const job = await plan(input, { ...settings, mode: 'publish' });
  const { api, writes } = mock();
  const post = api.post;
  api.post = async (path, fields) => {
    const r = await post(path, fields);
    if (path.endsWith('/publishChapter')) throw Error('连接中断');
    return r;
  };
  await assert.rejects(execute(api, job, async () => {}), /中断/);
  assert.equal(job.chapters[0].state, 'submitting');
  await execute(api, job, async () => {});
  assert.equal(writes.filter(p => p.endsWith('/publishChapter')).length, 1);
});

test('排期错一分钟不能记为成功', async () => {
  const job = await plan(input, { ...settings, mode: 'schedule', date: '2099-01-01', times: '08:30' });
  const { api, rows } = mock();
  const post = api.post;
  api.post = async (path, fields) => {
    const result = await post(path, fields);
    if (path.endsWith('/publishChapter')) rows[0].publishtime = '2099-01-01 08:31:00';
    return result;
  };
  await assert.rejects(execute(api, job, async () => {}), /回读/);
  assert.equal(job.chapters[0].state, 'submitting');
  assert.equal(beijingMinute('2099-01-01T00:30:00Z'), '2099-01-01 08:30');
});

test('建书核对起点站点和主子分类', async () => {
  let sent;
  const api = {
    async get(path) {
      if (path.endsWith('SiteNewV2')) return { maleList: [{ name: '起点中文网', sites: [{ site: 1 }] }] };
      if (path.endsWith('NewNovel')) return { categoryVos: [{ categoryid: 2, subcategoryList: [{ subcategoryid: 3 }] }] };
      return { novelList: [] };
    },
    async post(path, fields) { sent = fields; return { cbid: '123' }; }
  };
  const spec = { site: '1', categoryid: '2', subcategoryid: '3', title: '新书', intro: '简介' };
  await assert.rejects(createBook(api, { ...spec, site: '2' }), /站点/);
  await assert.rejects(createBook(api, { ...spec, categoryid: '3' }), /子分类/);
  assert.equal(sent, undefined);
  assert.equal((await createBook(api, spec)).book, '123');
  assert.equal(sent.title, '新书');
});

test('计划文件防覆盖、正文修改检测、CLI 默认离线预览', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'qidian-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'job.json');
  const job = await plan(input, settings);
  await createJob(file, job);
  await assert.rejects(createJob(file, job), { code: 'EEXIST' });
  const bin = new URL('../bin/qidian.js', import.meta.url).pathname;
  const preview = JSON.parse(execFileSync(process.execPath, [bin, 'run', file], { env: { ...process.env, QIDIAN_HOME: dir } }));
  assert.equal(preview.chapters[0].state, 'pending');
  const edited = JSON.parse(await readFile(file));
  edited.chapters[0].body = '改稿';
  await writeFile(file, JSON.stringify(edited));
  await assert.rejects(loadJob(file), /计划/);
});

test('传输层保留平台长整型 ID，业务拒绝通过错误返回', async () => {
  let reply = '{"returnCode":2000,"result":{"CBID":9007199254740993}}';
  const api = transport({ fetch: async () => ({ ok: () => true, text: () => reply, dispose: async () => {} }) }, 'test');
  assert.equal((await api.get('desk/book/getNovelsV2')).CBID, '9007199254740993');
  reply = '{"returnCode":4001,"returnMsg":"请登录"}';
  await assert.rejects(api.get('desk/book/getNovelsV2'), { code: 4001 });
});

test('审阅后按已有草稿 ID 排期，复用章节并校验正文', async () => {
  const { api, writes, rows } = mock();
  const draft = await plan(input, settings);
  await execute(api, draft, async () => {});
  const later = await plan(input, { ...settings, mode: 'schedule', date: '2099-01-01', times: '08:30',
    'draft-id': draft.chapters[0].ccid });
  const original = rows[0].content;
  rows[0].content = '后台修改过正文';
  await assert.rejects(execute(api, later, async () => {}), /正文不一致/);
  assert.equal(writes.length, 1);
  rows[0].content = original;
  await execute(api, later, async () => {});
  assert.equal(rows.length, 1);
  assert.equal(later.chapters[0].platformStatus, '5');
});

test('后台已有同名章时停止，不能覆盖已有章节', async () => {
  const { api, writes, rows } = mock();
  const job = await plan(input, settings);
  rows.push({ chaptertitle: job.chapters[0].title, CCID: '111111' });
  await assert.rejects(execute(api, job, async () => {}), /同名/);
  assert.deepEqual(writes, []);
});

import { parseArgs } from 'node:util';
import { mkdir, readFile } from 'node:fs/promises';
import { accountDir, atomicWrite, login, online } from './session.js';
import { books, options, createBook, bookSpec, volumes, id } from './platform.js';
import { plan, loadJob, createJob, summary, execute, locked } from './jobs.js';

const help = `qidian-publish-cli   起点公众章节管理
  login [--account 作者甲]
  books list
  books options [--site ID] [--category ID --subcategory ID]
  books create --file book.json [--confirm]
  chapters list --book ID
  schedule list --book ID
  plan 稿件 --book ID --volume ID --mode draft|publish|schedule [--from N --to N] [--draft-id CCID]
       [--date YYYY-MM-DD --times 08:30,20:30] --out serial.job.json
  run serial.job.json [--confirm] [--retry-uncertain]
  report serial.job.json

在线命令和 plan 接受 --account（默认 default）。run 使用计划绑定的账号。
所有结果输出 JSON，可显式传 --json。定时时间为北京时间。`;

function exact(args, size) {
  if (args.length !== size) throw Error('参数数量错误，请查看 --help');
}
function required(value, label) {
  if (!value) throw Error('缺少 ' + label);
  return value;
}
export async function run(argv = process.argv.slice(2)) {
  if (!argv.length || argv.includes('--help') || argv[0] === 'help') return console.log(help);
  const stringKeys = ['account', 'file', 'site', 'category', 'subcategory', 'book', 'volume', 'mode', 'from', 'to', 'date', 'times', 'out', 'draft-id'];
  const boolKeys = ['confirm', 'json', 'retry-uncertain'];
  const schema = Object.fromEntries([...stringKeys.map(k => [k, { type: 'string' }]), ...boolKeys.map(k => [k, { type: 'boolean' }])]);
  const { positionals: args, values: f } = parseArgs({ args: argv, options: schema, allowPositionals: true });
  const command = args.shift();
  const operationKey = ['books', 'chapters', 'schedule'].includes(command) ? command + ' ' + args[0] : command;
  const accepted = {
    login: [], 'books list': [], 'books options': ['site', 'category', 'subcategory'],
    'books create': ['file', 'confirm'], 'chapters list': ['book'], 'schedule list': ['book'],
    plan: ['book', 'volume', 'mode', 'from', 'to', 'date', 'times', 'out', 'draft-id'],
    run: ['confirm', 'retry-uncertain'], report: []
  }[operationKey];
  if (!Array.isArray(accepted)) throw Error('未知命令，请查看 --help');
  for (const key of Object.keys(f)) {
    if (!['json', 'account', ...accepted].includes(key)) throw Error(operationKey + ' 不支持 --' + key);
  }
  const account = f.account ?? 'default';
  const access = fn => online(account, fn);
  if (command === 'login') {
    exact(args, 0);
    return login(account);
  }
  if (command === 'plan') {
    exact(args, 1);
    const job = await plan(args[0], f);
    await createJob(required(f.out, '--out'), job);
    return summary(job);
  }
  if (command === 'report' || command === 'run') {
    exact(args, 1);
    const path = args[0];
    const job = await loadJob(path);
    if (f.account && f.account !== job.account) throw Error('账号与任务绑定不符');
    if (command === 'report' || !f.confirm) return summary(job);
    const dir = accountDir(job.account);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return locked(dir, () => locked(path, async () => {
      const current = await loadJob(path);
      if (current.account !== job.account) throw Error('任务账号已改变');
      return online(current.account, api => execute(api, current, () => atomicWrite(path, current), f['retry-uncertain']));
    }));
  }
  exact(args, 1);
  const operation = command + ' ' + args[0];
  if (operation === 'books list') return access(books);
  if (operation === 'books options') return access(async api => {
    const result = await options(api, f.site);
    if (!f.category && !f.subcategory) return result;
    return api.get('novel/getnovelgrouplist', { site: required(f.site, '--site'),
      categoryid: required(f.category, '--category'), subcategoryid: required(f.subcategory, '--subcategory') });
  });
  if (operation === 'books create') {
    const spec = bookSpec(JSON.parse(await readFile(required(f.file, '--file'), 'utf8')));
    if (!f.confirm) return { preview: true, ...spec };
    const dir = accountDir(account);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    return locked(dir, () => access(api => createBook(api, spec)));
  }
  if (operation === 'chapters list' || operation === 'schedule list') return access(async api => {
    const result = await volumes(api, id(f.book, '作品'));
    return result.map(v => ({ volume: String(v.CVID), title: v.showtitle || v.volumename, isvip: v.isvip,
      chapters: (v.chapters || []).filter(c => operation === 'chapters list' || String(c.status) === '5')
        .map(c => ({ ccid: String(c.CCID), title: c.chaptertitle, status: c.status, publishTime: c.publishtime })) }));
  });
  throw Error('未知命令，请查看 --help');
}

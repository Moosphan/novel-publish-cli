import { randomUUID } from 'node:crypto';

export function id(value, label) {
  const text = String(value ?? '');
  if (!/^[1-9]\d*$/.test(text)) throw Error(label + '需为正整数 ID（JSON 中请用字符串）');
  return text;
}

export async function books(api) {
  const result = await api.get('desk/book/getNovelsV2');
  if (!Array.isArray(result?.novelList)) throw Error('无法识别作品列表');
  return result.novelList.filter(b => b.CBID && !Number(b.personalNovel)).map(b => ({
    book: String(b.CBID), title: b.title || b.name, site: b.site
  }));
}

export async function volumes(api, book) {
  const data = await api.get('desk/chapter/getVolumeChapters', { CBID: book, showVolumeNumber: '-1' });
  if (!Array.isArray(data?.volumes)) throw Error('无法识别分卷列表');
  return data.volumes;
}

export async function sites(api) {
  const data = await api.get('novel/getFreeTypeSiteNewV2', { actarticleidx: '0' });
  const groups = ['maleList', 'femaleList', 'newMediaList'].flatMap(k => data?.[k] || []);
  return groups.flatMap(g => (g.sites || []).map(s => ({
    site: String(s.site), name: s.showSiteName || g.name, platform: g.name
  }))).filter(s => /起点/.test(s.name) || /起点/.test(s.platform));
}

export async function options(api, site) {
  const available = await sites(api);
  if (!site) return available;
  if (!available.some(s => s.site === site)) throw Error('该站点不在当前账号的起点站点列表中');
  const data = await api.get('novel/getInfoWhenNewNovel', { site, actarticleidx: '0' });
  if (!Array.isArray(data?.categoryVos)) throw Error('无法读取起点分类');
  return data.categoryVos;
}

export function bookSpec(spec) {
  for (const field of ['site', 'categoryid', 'subcategoryid', 'title', 'intro']) {
    if (typeof spec[field] !== 'string' || !spec[field].trim()) throw Error('建书资料缺少字符串字段 ' + field);
  }
  if ([...spec.title.trim()].length > 15) throw Error('书名最多 15 字');
  return { site: spec.site, categoryid: spec.categoryid, subcategoryid: spec.subcategoryid,
    title: spec.title.trim(), intro: spec.intro.trim(), novelgroup: String(spec.novelgroup || '') };
}

export async function createBook(api, spec) {
  const categories = await options(api, spec.site);
  const main = categories.find(c => String(c.categoryid) === spec.categoryid);
  if (!main?.subcategoryList?.some(s => String(s.subcategoryid) === spec.subcategoryid))
    throw Error('分类与子分类组合未在当前站点找到');
  if ((await books(api)).some(b => b.title === spec.title)) throw Error('账号下已有同名作品，请先核对作品列表');
  const result = await api.post('novel/createnovel', { ...spec, site: Number(spec.site),
    canduplicationtitle: 0, isprecollection: 0 }, true);
  const book = id(result?.cbid ?? result?.CBID ?? result?.BID ?? result?.bid ?? result, '创建结果');
  return { book, title: spec.title };
}

export function draftFields(job, ch) {
  return { CBID: job.book, CCID: '-1', CVIDSelect: job.volume, chapterTypeSelect: '-1',
    chaptertitle: ch.title, content: ch.body, chapterextra: '', status: '1', type: 'add',
    reqid: randomUUID(), autoSave: '', chapterimportid: '', bookRecommds: '', correctIdx: '', createtime: '' };
}

export function publishFields(job, ch, bookTitle, saved) {
  return { CBID: job.book, CCID: ch.ccid, CVID: job.volume, booktitle: bookTitle,
    chaptertitle: ch.title, content: ch.body, chapterextra: '', chaptertype: '-1', vipflag: '-1',
    chapterword: String(saved.actualwords ?? [...ch.body.replace(/\s/gu, '')].length),
    type: 'update', status: job.mode === 'schedule' ? '5' : '2',
    publishtime: ch.at || String(Date.now()), reqid: randomUUID(), enterAudit: '0',
    appMonthTicket: '', bookRecommds: '' };
}

export function beijingMinute(raw) {
  if (/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d(:\d\d)?$/.test(String(raw)))
    return String(raw).replace('T', ' ').slice(0, 16);
  const value = String(raw ?? '');
  const ms = /^\d{10}$/.test(value) ? Number(value) * 1000 :
    /^\d{13}$/.test(value) ? Number(value) : /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
  if (Number.isFinite(ms)) return new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
  return null;
}

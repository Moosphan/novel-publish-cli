// Each platform owns its command grammar, job validation, sessions and remote protocol.
// Only the registry knows which implementations are installed.
export function createRegistry(adapters) {
  const registered = new Map();
  for (const adapter of adapters) {
    if (!/^[a-z][a-z0-9-]*$/.test(adapter.id) || !adapter.name ||
        !Array.isArray(adapter.capabilities) || typeof adapter.run !== "function" ||
        typeof adapter.matchesJob !== "function") {
      throw Error("平台实现缺少 id、name、capabilities、run 或 matchesJob");
    }
    if (registered.has(adapter.id)) throw Error("平台重复注册：" + adapter.id);
    registered.set(adapter.id, adapter);
  }
  function get(id) {
    const adapter = registered.get(id);
    if (!adapter) throw Error("未知平台：" + id + "；可选 " + [...registered.keys()].join(", "));
    return adapter;
  }
  return {
    get,
    list() {
      return [...registered.values()].map(({ id, name, capabilities, accountHome }) =>
        ({ id, name, capabilities, accountHome }));
    },
    forJob(job) {
      if (!job || typeof job !== "object") throw Error("无法识别任务文件");
      const candidates = [...registered.values()].filter(adapter => adapter.matchesJob(job));
      if (candidates.length !== 1) throw Error("任务格式未知或同时匹配多个平台");
      const adapter = candidates[0];
      if (job.platform !== undefined && job.platform !== adapter.id)
        throw Error("任务的平台标记与任务格式不符");
      return adapter;
    },
  };
}

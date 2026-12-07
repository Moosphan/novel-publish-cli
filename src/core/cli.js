import { readFile } from "node:fs/promises";
import { platforms } from "../platforms/index.js";

const help = `novel-publish-cli · 多平台内容发布与管理
  novel-publish-cli platforms [--json]
  novel-publish-cli --platform fanqie|qidian <平台命令> [参数]
  novel-publish-cli --platform qidian --help
  novel-publish-cli run|report <任务文件> [参数]

全局 --platform 放在平台命令之前。run、report 和 resolve 可从任务文件识别平台。
平台命令支持范围由对应实现提供，可用 platforms 查询。
已有任务继续复用原账号会话。写入操作沿用各平台的 --confirm 行为。`;

export async function runCli(argv, { platform, registry = platforms } = {}) {
  let requested = platform;
  let args = [...argv];
  if (args[0] === "--platform" || args[0]?.startsWith("--platform=")) {
    const value = args[0] === "--platform" ? args.splice(0, 2)[1] : args.shift().slice(11);
    if (!value || value.startsWith("-")) throw Error("--platform 需要平台 ID");
    if (requested && requested !== value) throw Error("该兼容命令固定使用平台 " + requested);
    requested = value;
  }
  if (!requested && (!args.length || ["--help", "-h", "help"].includes(args[0]))) {
    console.log(help);
    return;
  }
  if (!requested && ["--version", "-V"].includes(args[0])) {
    const { version } = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
    console.log(version);
    return;
  }
  if (!requested && args[0] === "platforms") {
    if (args.slice(1).some(arg => arg !== "--json")) throw Error("platforms 仅接受 --json");
    console.log(JSON.stringify({ platforms: registry.list() }, null, 2));
    return;
  }
  if (["run", "report", "resolve"].includes(args[0]) &&
      !args.some(arg => ["--help", "-h"].includes(arg))) {
    // Locate the task even when the platform's options precede the positional.
    const valueOptions = new Set(["--account", "--format", "--chapter", "--as"]);
    let task;
    for (let index = 1; index < args.length; index++) {
      const argument = args[index];
      if (argument === "--") { task = args[index + 1]; break; }
      if (valueOptions.has(argument)) { index++; continue; }
      if (!argument.startsWith("-")) { task = argument; break; }
    }
    if (task) {
      const job = JSON.parse(await readFile(task, "utf8"));
      const owner = registry.forJob(job);
      if (requested && requested !== owner.id) throw Error("任务属于 " + owner.id + "，与所选平台 " + requested + " 不符");
      requested = owner.id;
    }
  }
  if (!requested) throw Error("请在命令前指定 --platform；可用 platforms 查看已接入平台");
  const result = await registry.get(requested).run(args);
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
}

export async function startCli(platform) {
  const args = process.argv.slice(2);
  try {
    await runCli(args, { platform });
  } catch (error) {
    const message = error.code === "ELOCKED" ? "任务或账号目录正在使用" : error.message;
    if (args.includes("--json")) console.error(JSON.stringify({ error: message }));
    else console.error("错误：" + message);
    process.exitCode = 1;
  }
}

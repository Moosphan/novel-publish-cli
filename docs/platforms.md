# novel-publish-cli 平台扩展

平台通过注册表接入。共用模块处理文件与本地内容，各平台负责登录、远端字段、状态判定和提交恢复。当前内置番茄与起点，未来可接入文章或其他内容平台。

## 目录与职责

| 位置 | 职责 |
| --- | --- |
| `src/core/cli.js` | 统一入口、平台选择、旧任务识别、错误输出 |
| `src/core/platforms.js` | 平台接口校验、注册和任务归属判定 |
| `src/core/manuscript.js` | TXT/MD/ZIP 导入、编码处理、章号冲突检查和北京时间排期 |
| `src/core/chapter-tools.js` | 按章比对与排期日历，平台按需使用 |
| `src/core/storage.js` | 权限 0600 的 JSON 原子保存、新任务防覆盖、文件锁 |
| `src/platforms/fanqie/` | 番茄账号选择、表单、分类、浏览器自动化、任务格式及命令 |
| `src/platforms/qidian/` | 阅文会话、业务请求、分卷、草稿与发布回读、任务格式及命令 |
| `src/platforms/index.js` | 安装的平台列表 |
| `bin/` | 统一命令与两个平台兼容入口 |

根目录原有 `src/*.js` 作为兼容导出保留。分类 JSON 延续原路径，分类读取实现已归入番茄目录。两种平台会话仍在原目录，由平台管理，不会因统一命令名而复制浏览器数据库或切换账号。

## 任务执行与恢复

```mermaid
flowchart TD
    Input["本地稿件与目标平台"] --> Plan["平台命令生成计划 · 通用模块解析与排期"]
    Plan --> Job["原子保存任务文件"]
    Job --> Select["统一入口识别任务所属平台"]
    Select --> Validate["平台校验摘要、账号和后台环境"]
    Validate --> Lock["锁定任务与账号资源"]
    Lock --> Submit["平台提交草稿、发布或排期"]
    Submit --> Verify{"按平台规则核验结果"}
    Verify -->|匹配| Save["持久化结果 · 继续下一章"]
    Save --> Submit
    Verify -->|失败或结果不明| Stop["保存恢复状态并停止"]
    Stop --> Reconcile["回读平台记录或人工核对"]
    Reconcile --> Validate
```

图中是两种实现的共同执行阶段。具体锁定顺序、完成状态和待核对处理由平台任务模块实现。平台会先检查已完成项，任务完成后返回报告。

## 平台接口

每个平台导出一个对象。接口在应用内使用，`run(argv)` 是异步命令入口；直接返回的结果由统一入口输出 JSON，也可由平台按原有命令约定输出。`matchesJob(job)` 必须只读、无网络请求，只识别自己的任务结构。后续由平台的任务加载器完整核验正文摘要、账号和状态。

```js
export default {
  id: "notes",
  name: "协作文章",
  capabilities: ["articles.create", "articles.publish", "report"],
  accountHome: "~/.notes-publisher",
  matchesJob(job) {
    return job.platform === "notes" && job.version === 1;
  },
  async run(argv) {
    const { run } = await import("./cli.js");
    return run(argv);
  },
};
```

在 `src/platforms/notes/` 实现自己的命令模块，在 `src/platforms/index.js` 导入并加入 `createRegistry` 的数组。即可使用 `novel-publish-cli --platform notes articles publish ...`，核心无需认识文章字段。`capabilities` 列出已实现的能力，用于查询，具体命令和参数的校验仍由该平台负责。

可以按需导入共用函数：

```js
import { saveJson, locked } from "../../core/storage.js";
import { importChapters, scheduleTimes } from "../../core/manuscript.js";
```

通用层不规定内容必须有章节，也不规定所有平台都支持建书或定时。文章平台自行提供 `articles` 等命令。输入资料、平台校验、上传结果与审核状态在对应平台实现中处理。

## 任务与会话兼容

- `fanqie-publish-cli` 固定选择番茄；`qidian-publish-cli` 固定选择起点。原参数继续有效。
- `novel-publish-cli --platform fanqie|qidian ...` 是统一入口。`--platform` 位于平台命令前，支持 `--platform=qidian`。
- `novel-publish-cli run JOB`、`report JOB`、`resolve JOB` 先读取任务结构识别归属；显式选错平台时在调用平台实现前报错。
- 原番茄任务用 `fingerprint` 与 `origin` 识别，原起点任务用 `hash`、`account` 和 `volume` 识别。正文摘要和恢复状态继续由原加载器验证。未知或同时匹配两个实现的任务会报错。
- 若任务包含 `platform` 字段，它必须与识别到的平台一致。新平台的任务应从创建时明确记录自己的 `platform` 并将它纳入完整性校验。
- 番茄会话继续使用 `~/.fanqie-publish-cli` 及原 `FANQIE_*` 环境变量；起点使用 `~/.qidian-publish-cli` 及原 `QIDIAN_*` 变量。起点旧任务里的账号绑定与章节 ID 可以继续使用。

平台的任务状态和失败语义各自保留。例如番茄的 `uncertain` 仍需人工核对，起点会先按章节 ID 回读。浏览器点击与接口提交发生结果不明时，不能因为统一入口而自动重建章节或跨平台重试。

## 验证

`npm test` 覆盖两个平台的现有回归、统一入口路由、跨平台误选拦截，以及第三种文章平台的接口注册。测试使用离线计划和本地模拟后台。合并验证期间无需向真实作者作品写入。

平台目录位置和统一命令不会改变起点的新书审核限制。原生排期、VIP 章节、封面等功能是否可用，以相应平台当前实现及后台回执为准。

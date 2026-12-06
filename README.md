![fanqie-publish-cli · 番茄小说章节发布工具](docs/banner.jpg)

# fanqie-publish-cli

在终端管理番茄作家账号下的长篇作品。用命令行参数或 JSON 文件准备建书资料，用本地稿件生成发布计划，核对后再提交到作家后台。支持交互式浏览器登录，无需安装 Chrome 扩展。

## 安装与试用

需要 Node.js 22+ 和 npm。以下命令从源码安装工具，在终端直接预览建书资料。

```sh
git clone https://github.com/Moosphan/fanqie-publish-cli.git
cd fanqie-publish-cli
npm ci
npm link
npx playwright install chromium
fanqie-publish-cli books create --title 钟楼来信 --contract-mode completed
```

也可以从 [GitHub Releases](https://github.com/Moosphan/fanqie-publish-cli/releases) 下载安装包，用 `npm install -g ./fanqie-publish-cli-0.5.1.tgz` 安装。使用本机 Chrome 时可设置 `FANQIE_BROWSER_CHANNEL=chrome`。

## 选择账号和作品

首次使用时运行 `fanqie-publish-cli login`，在浏览器中完成认证。多位作者共用电脑时，可给每个账号起一个本地别名，分别登录。

```sh
fanqie-publish-cli account use 作者甲
fanqie-publish-cli login
fanqie-publish-cli books list
fanqie-publish-cli books use 钟楼来信
fanqie-publish-cli books current
```

`account list` 列出本地账号，`account current` 显示当前别名和作品。`books use` 支持完整书名或 ID，同名时传 ID。选好作品后，更新资料、查章节和生成计划都可省略 `--book`，显式传入的书号优先。切回别名会恢复该账号的默认作品。

账号索引、当前账号和登录会话保存在全局 `~/.fanqie-publish-cli`，从任意项目目录运行都复用同一套账号。每个账号分别保存默认作品、浏览器类型、Cookie 和 Local Storage。首次成功联网后会生成权限为 `0600` 的会话备份，浏览器目录丢失或 Cookie 无法解密时自动恢复缺失项，已刷新的 Cookie 继续沿用。番茄服务端撤销或过期的登录仍需重新认证。

如果以前用 `default` 登录，想给这个已登录账号起名，先切回它，再运行重命名命令。重命名保留浏览器目录、Cookie 和已创建任务的绑定。

```sh
fanqie-publish-cli account use default
fanqie-publish-cli account rename 作者甲
fanqie-publish-cli books list --headless
```

`account use 新别名` 会创建独立账号，首次登录由对应作者认证。`account use 已有别名` 恢复该账号的会话。使用系统 Chrome 首次登录时设置 `FANQIE_BROWSER_CHANNEL=chrome`，成功联网后 CLI 会记住选择，后续命令可省略此变量。

`FANQIE_HOME` 用于兼容旧目录迁移，全局账号索引首次初始化时会导入其中的旧账号，并保留原浏览器路径与任务绑定。之后改变该变量或工作目录，继续使用全局当前账号。`FANQIE_ACCOUNTS_HOME` 可显式迁移整套全局配置或隔离测试环境。旧路径在迁移后仍用于对应账号的浏览器数据。各账号会话备份属于登录凭据，应保存在本机用户目录中。

## 用代号建书或更新分类

按中文名查代号可直接浏览[分类与标签对照表](docs/catalog.md)，或跳到[女频主分类](docs/catalog.md#女频主分类)、[男频主分类](docs/catalog.md#男频主分类)、[共用内容情节](docs/catalog.md#共用内容情节)。已安装 CLI 时，运行 `fanqie-publish-cli help catalog` 可离线查看整表。

下面的查询命令可以按关键词筛选。去掉 `--offline` 即可读取当前账号创建页开放的签约模式、标签和征文活动。征文资格受主分类影响，可以带上 `--category` 查询。

```sh
fanqie-publish-cli books options --channel female --offline --search 悬疑
fanqie-publish-cli books options --channel female --category fr-category-001 --json

fanqie-publish-cli books create --title 钟楼来信 --contract-mode completed \
  --channel female --reading-category fr-category-001 \
  --reading-theme fr-theme-013 --content-plot ct-plot-118

fanqie-publish-cli books update --book 123 --reading-theme fr-theme-012
```

上例创建时选女频悬疑、悬疑主题与推理情节。更新示例把该书阅读标签的主题组替换为“古代”。更新时只填要改的组，作品原频道用于核对阅读代号。上述两条作品操作默认离线预览，加 `--confirm` 才会登录后台核对选项并提交。已有脚本可继续传平台名称。

| 标签层级 | 组名和每组上限 |
| --- | --- |
| 频道 → 阅读标签 | 主分类 `category` 1 项，主题 `theme`、角色 `role`、情节 `plot` 各 2 项 |
| 内容标签 | 情节 `plot` 4 项、情感 `emotion` 2 项、人设 `character` 4 项、世界观 `worldview` 1 项 |

作品资料也可通过 `--file` 复用。建书必填 1–15 字的书名及签约模式（`serial` 连载或 `completed` 完本）。选填主角名、50–500 字简介、封面及活动代号。封面为 600 × 800 的 JPEG/PNG，最大 5 MiB。已有作品可以改封面、简介、主角，以及后台允许修改的标签。

```sh
fanqie-publish-cli books create --example > book.json
fanqie-publish-cli books create --file book.json --json
fanqie-publish-cli books update --example > patch.json
fanqie-publish-cli books update --book 123 --file patch.json --json
```

示例书号 `123` 用于预览，实际提交时替换为自己的书号。字段类型、分组更新和 JSON 输出见 [JSON 格式手册](docs/json.md)，也可运行 `fanqie-publish-cli help json`。

## 连载管理

以下命令以当前作品为目标。查询章节、比对及日历需要登录，生成本地计划可以离线进行。

| 用途 | 命令示例（前缀均为 `fanqie-publish-cli`） |
| --- | --- |
| 查后台章节和草稿 | `chapters list --json`，只看审核中可加 `--status review` |
| 比对本地稿件与后台 | `chapters diff ./chapters --json`，按章号列出缺章、重号、标题或正文差异，单列无法核对的正文 |
| 查看排期 | `schedule list --days 14`，加 `--job serial.job.json` 可合并同一作品的定时计划，查看空档和时间冲突 |
| 修改已有草稿 | `drafts update --chapter 1 --from-file examples/chapters/001.md`，先预览原稿与新稿，加 `--confirm` 保存 |
| 查看进度或导出 CSV | `report serial.job.json --json` 或 `report serial.job.json --format csv > report.csv` |
| 登记人工核对结果 | `resolve serial.job.json --chapter 2 --as done` 或 `--as retry` |

稿件支持 TXT、Markdown、目录和 ZIP，一文件一章。将日期替换为未来日期，排期按北京时间计算。

```sh
fanqie-publish-cli plan ./chapters --from 10 --to 19 \
  --mode schedule --date YYYY-MM-DD --times 08:30,20:30 --ai yes --out serial.job.json
fanqie-publish-cli schedule list --from YYYY-MM-DD --days 7 --job serial.job.json
fanqie-publish-cli run serial.job.json --confirm
```

`fill` 试填并截图，`draft` 存草稿，`publish` 立即提交，`schedule` 按计划提交。立即或定时提交时按稿件实际情况填写 `--ai yes|no`。出现 `submitting` 或 `uncertain` 时先在后台核对结果，再用 `resolve` 登记。

### 用自然语言发布

安装 CLI 后，将仓库的 [fanqie-publish Skill](skills/fanqie-publish/SKILL.md) 文件夹复制到 Codex 的技能目录，例如从仓库根目录执行：

```sh
mkdir -p ~/.codex/skills
cp -R skills/fanqie-publish ~/.codex/skills/
```

新会话中可以说：“用 $fanqie-publish 查看这个账号的作品，把 ./chapters 的第 1 至 3 章给《钟楼来信》做成草稿计划，先给我看。” Skill 会调用 CLI，生成可核对的计划。

## 架构与流程

```mermaid
flowchart LR
    User["终端 / 自然语言 Skill"] --> CLI["命令行"]
    CLI --> Meta["作品资料与封面校验"]
    CLI --> Plan["稿件解析与排期"]
    Plan --> Job["本地任务文件"]
    CLI --> Run["章节执行与恢复"]
    Run <--> Job
    Meta --> Browser["Playwright · 账号独立浏览器"]
    Run --> Browser --> Site["番茄作家后台"]
```

```mermaid
flowchart LR
    Login["登录"] --> Book["选书或建书"]
    Book --> Preview["预览章节计划"]
    Preview --> Submit["执行"] --> Result{"后台核对"}
    Result -->|匹配| Next["记录结果，继续下一章"]
    Result -->|结果不明| Verify["人工核对并登记"] --> Submit
```

**开发自测**　在源码目录执行 `npm test`。端到端用例使用 Chromium 和本地模拟作家后台；线上表单或账号权限变化可能影响提交。

本项目由社区独立维护，代码使用 [MIT 许可证](LICENSE)。番茄小说名称与标识归其权利人所有。

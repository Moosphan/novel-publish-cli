# novel-publish-cli

![novel-publish-cli · 一站式小说发布与管理，支持番茄小说与起点中文网](docs/novel-publish-cli-banner.webp)

在终端集中管理多个写作平台的账号、作品和章节。当前接入番茄小说与起点中文网，提供建书、稿件导入、草稿、发布与平台定时排期。共用模块处理本地内容和任务文件，各平台实现自己的登录、字段校验和提交流程。

## 安装

需要 Node.js 22+ 和 npm。在本地从源码安装：

```sh
git clone https://github.com/Moosphan/novel-publish-cli.git
cd novel-publish-cli
npm ci
npx playwright install chromium
npm link
novel-publish-cli --help
```

也可在源码目录执行 `npm pack`，再用 `npm install -g ./novel-publish-cli-0.6.0.tgz` 安装生成的包。版本号以 `package.json` 为准。

## 选择平台

```sh
novel-publish-cli platforms --json
novel-publish-cli --platform fanqie --help
novel-publish-cli --platform qidian --help
```

全局参数 `--platform` 放在平台命令之前。下面的功能由各自的平台实现提供，具体参数见平台帮助。

| 能力 | 番茄小说 | 起点中文网 |
| --- | --- | --- |
| 登录与账号 | 本地别名、切换账号、默认作品 | 登录时指定本地别名 |
| 作品管理 | 创建作品、修改资料与封面、分类代号 | 创建作品、查询站点、分类与编辑组 |
| 章节管理 | 列表、本地比对、修改已有草稿 | 分卷与章节列表、按原草稿 ID 提交 |
| 发布与排期 | 存草稿、立即发布、平台定时发布 | 存草稿、立即发布、平台定时发布 |
| 任务恢复 | 报告、结果待核对登记 | 报告、按章节 ID 回读核验 |

平台后台的审核、账号权限和提交频率限制仍会影响执行结果。

## 登录与建书

```sh
novel-publish-cli --platform fanqie login
novel-publish-cli --platform fanqie books list --headless --json
novel-publish-cli --platform fanqie books create --example > fanqie-book.json
novel-publish-cli --platform fanqie books create --file fanqie-book.json

novel-publish-cli --platform qidian login --account 作者甲
novel-publish-cli --platform qidian books list --account 作者甲
novel-publish-cli --platform qidian books options --account 作者甲
novel-publish-cli --platform qidian books create --file examples/qidian/book.json --account 作者甲
```

建书命令默认预览资料，填写并核对后加 `--confirm` 提交。起点示例文件包含占位符，需按 `books options` 返回的站点、主分类和子分类 ID 填写。所有平台 ID 使用字符串。

## 导入与排期

稿件支持 TXT、Markdown、目录和 ZIP，一文件一章。工具解析章号、标题和正文，按章号排序并检查重复。日期和时段按北京时间计算。

番茄的发布计划需按稿件实际情况填写 AI 使用声明：

```sh
novel-publish-cli --platform fanqie plan ./chapters --book BOOK_ID \
  --mode schedule --date 2030-01-20 --times 08:30,20:30 \
  --ai yes --out fanqie.job.json
```

起点需先查询分卷，使用目标作品的公众正文卷 ID：

```sh
novel-publish-cli --platform qidian chapters list --book BOOK_ID --account 作者甲
novel-publish-cli --platform qidian plan ./chapters --book BOOK_ID --volume VOLUME_ID \
  --account 作者甲 --mode schedule --date 2030-01-20 --times 08:30,20:30 --out qidian.job.json
```

替换示例书号、卷号和未来日期，再查看任务并执行：

```sh
novel-publish-cli report qidian.job.json
novel-publish-cli run qidian.job.json --confirm
novel-publish-cli report fanqie.job.json --json
novel-publish-cli run fanqie.job.json --confirm --headless
```

`run`、`report` 和 `resolve` 从任务格式识别所属平台；显式选错平台时会报错。`resolve` 目前由番茄实现。平台接受定时排期后由平台执行。

## 架构

```mermaid
flowchart TB
    User["终端 / 自动化脚本 / Skill"] --> CLI["novel-publish-cli"]
    Legacy["fanqie-publish-cli / qidian-publish-cli"] --> CLI
    CLI --> Registry["平台注册表 · 能力查询 · 任务归属识别"]
    Registry --> Fanqie["番茄实现 · 账号 / 分类 / 表单 / 任务状态"]
    Registry --> Qidian["起点实现 · 会话 / 分卷 / 业务请求 / 回读核验"]
    Registry -. 注册扩展 .-> Other["其他平台实现 · 自有命令与字段"]
    Fanqie --> Core["通用模块 · 稿件解析 / 北京时间排期 / 原子保存 / 文件锁"]
    Qidian --> Core
    Other --> Core
    Core <--> Jobs["本地任务文件"]
    Fanqie <--> FSession["番茄账号与浏览器会话"]
    Qidian <--> QSession["起点账号与登录会话"]
    Fanqie <--> FRemote["番茄作家后台"]
    Qidian <--> QRemote["阅文作家专区"]
```

平台目录按业务实现划分。增加平台时实现适配器并加入注册表，可按需复用通用模块。任务格式、审核状态和恢复策略由各平台维护。[平台接口与扩展指南](docs/platforms.md)

## 兼容与账号数据

旧命令 `fanqie-publish-cli` 和 `qidian-publish-cli` 继续可用，各自固定对应平台。旧任务文件仍可读取和恢复。

番茄会话沿用 `~/.fanqie-publish-cli` 和 `FANQIE_*` 环境变量；起点会话沿用 `~/.qidian-publish-cli` 和 `QIDIAN_*` 环境变量。任务绑定的账号、浏览器目录和远端章节 ID 延续原有规则。

## 文档与开发

- [番茄平台使用说明](docs/fanqie.md)
- [起点平台使用说明与验证范围](docs/qidian.md)
- [平台接口、目录与恢复流程](docs/platforms.md)
- [番茄分类及标签代号](docs/catalog.md)
- [番茄 JSON 输入与输出](docs/json.md)
- [番茄自然语言发布 Skill](skills/fanqie-publish/SKILL.md)

在仓库根目录执行 `npm test`。测试覆盖稿件和排期、旧任务兼容、平台路由、跨平台误选、第三种内容平台注册，以及本地模拟后台的执行与恢复。真实平台页面或接口变化仍需按实际账号验收。

代码采用 [MIT 许可证](LICENSE)。相关平台名称与标识归其权利人所有。

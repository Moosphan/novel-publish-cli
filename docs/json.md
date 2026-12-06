# 命令行里的 JSON 怎么用

建书和补录也支持直接传字段。例如 `books create --title 钟楼来信 --contract-mode completed --channel female --reading-category fr-category-001 --content-plot ct-plot-118`，或 `books update --book 123 --protagonist2 林舟`。完整参数见对应子命令的 `--help`。

| 遇到的命令 | 文件由谁准备 | 用在哪里 |
| --- | --- | --- |
| `books create --file book.json` | 作者填写建书资料，可用 `books create --example` 生成模板 | 读取书名、签约模式及选填资料 |
| `books update --book ID --file patch.json` | 作者只填写这次要改的字段，可用 `books update --example` 生成模板 | 修改指定作品 |
| `plan … --out serial.job.json` | CLI 从本地稿件生成任务文件 | `run`、`report`、`resolve` 都接收这个文件的路径 |
| 任一业务命令加 `--json` | CLI 在标准输出打印结果 | 给脚本或 Skill 读取。这个开关无需附带参数 |

下面的建书与补录示例都可离线预览。核对目标账号、书号和资料后，使用同一条命令加 `--confirm` 提交。

## 查可用代号

[分类与标签代号对照表](catalog.md) 列出每个中文名称、对应代号及所属 JSON 字段。

```sh
fanqie-publish-cli books options --channel female --offline --search 女频悬疑 --json
fanqie-publish-cli books options --channel female --category fr-category-001 --json
```

第一条本地查询返回如下结果。代号由 CLI 维护，可以直接写进作品资料或传给对应分组参数。`--search` 按名称或代号过滤返回项。

```json
{
  "source": "offline",
  "channel": "female",
  "category": null,
  "contractModes": [],
  "activities": null,
  "readingTags": { "category": [{"code":"fr-category-001","name":"女频悬疑"}], "theme": [], "role": [], "plot": [] },
  "contentTags": { "plot": [], "emotion": [], "character": [], "worldview": [] }
}
```

第二条使用已登录账号，读取该频道和主分类下的可选项，返回 `source: "live"`。签约模式、活动和标签都用 `{"code":"…","name":"…"}` 表示。活动 `null` 表示当前来源未提供可核验的数据，空数组表示查询结果为空。省略 `--category` 时返回尚未选择主分类时可见的活动。离线字典的标签来自 2026-10-25 的长篇创建页快照，签约模式列出通用值，账号实际权限和新增标签要在线查询。

## 创建作品 · book.json

最简文件只有两个字符串：

```json
{
  "title": "钟楼来信",
  "contractMode": "completed"
}
```

把上面的内容保存为 UTF-8 编码的 `book.json`，运行 `fanqie-publish-cli books create --file book.json --json`。也可以在任意目录生成带简介、主角和分组标签的模板，再编辑：

```sh
fanqie-publish-cli books create --example > book.json
fanqie-publish-cli books create --file book.json --json
```

| JSON 键 | 类型与必填条件 | 值或限制 |
| --- | --- | --- |
| `title` | 字符串，必填 | 1–15 字。支持中文、英文字母、数字和全角标点 `，：！？【】`，不能含空格。 |
| `contractMode` | 字符串，必填 | `"serial"` 连载签约，`"completed"` 完本签约。实际可选项取决于账号。 |
| `channel` | 字符串，选填 | `"male"` 男频或 `"female"` 女频。按频道选择对应标签。 |
| `protagonist`、`protagonist2` | 字符串，分别选填 | 第一、第二主角名，各最多 5 字；两个名字应不同。 |
| `synopsis` | 字符串，选填 | 填写时为 50–500 字，换行不计。JSON 字符串中的换行写成 `\n`。 |
| `cover` | 字符串，选填 | 本地图片路径，如 `"covers/钟楼来信.jpg"`。文件内相对路径以 JSON 所在目录为起点。JPEG 或 PNG，600 × 800 像素，最大 5 MiB。 |
| `readingTags` | 对象或字符串数组，选填 | 分组对象中 `category` 必填，为单个主分类字符串。`theme`（主题）、`role`（角色）、`plot`（情节）均为字符串数组，每组最多 2 项。 |
| `contentTags` | 对象或字符串数组，选填 | 分组对象中至少选一个标签。`plot`（情节）、`emotion`（情感）、`character`（人设）、`worldview`（世界观）均为字符串数组，上限依次为 4、2、4、1。 |
| `activity` | 字符串，选填 | 在线查询所得的活动代号，兼容后台显示的全名。省略时清除表单预选活动。 |

把以下字段加入建书对象即可指定女频悬疑、悬疑主题和推理情节。阅读标签分男频和女频，内容标签按独立分组查代号。

```json
{
  "channel": "female",
  "readingTags": { "category": "fr-category-001", "theme": ["fr-theme-013"] },
  "contentTags": { "plot": ["ct-plot-118"] }
}
```

简写也接受 `"readingTags": ["fr-category-001", "fr-theme-013"]` 或 `"contentTags": ["ct-plot-118"]`，最多分别为 7、11 项。同名选项可用分组对象或对应的命令行分组参数指定。每套标签只选一种写法，例如 `--reading-tags` 与 `--reading-theme` 不能混用，文件里的 `readingTags` 与命令行阅读标签参数也不能重复指定。每个列表内的标签须唯一。历史资料文件和脚本仍可使用与当前后台完全匹配的名称。

可选字段暂时不填就省略该键。CLI 读取标准 JSON，键和字符串使用双引号。命令行参数用 `--contract-mode`，文件内写 `contractMode`。同一字段只能指定一次，例如文件已经有 `cover` 时，再传 `--cover` 会报错。离线预览通过后，实际提交还要满足当前账号的表单要求。

## 修改作品 · patch.json

只改第二主角时，整个文件可以只有一行：

```json
{ "protagonist2": "林舟" }
```

```sh
fanqie-publish-cli books update --example > patch.json
fanqie-publish-cli books update --book 123 --file patch.json --json
```

`123` 是预览示例书号。提交时从 `books list` 复制真实 ID 到 `--book`。补录可指定 `cover`、`synopsis`、`protagonist`、`protagonist2`、`readingTags` 或 `contentTags`，至少写一项。例如只换封面时，文件内容为 `{"cover":"./新版封面.png"}`。未提供的字段保留原值。

上面的补录预览输出：

```json
{"status":"preview","id":"123","book":{"protagonist2":"林舟"}}
```

要更换某个标签分组，只提交该组的新值。下例把女频阅读主题替换为“古代”，清空阅读角色。主分类、情节和内容标签继续沿用作品原值。更新不接收 `channel`，执行时使用该书已有频道，签约锁定等不可编辑状态会返回错误。

```json
{ "readingTags": { "theme": ["fr-theme-012"], "role": [] } }
```

## 章节任务 · serial.job.json

从仓库根目录运行以下命令。第一条读取随仓库提供的示例稿件，创建一个新的任务文件。第二条读取同一个文件并输出报告。

```sh
fanqie-publish-cli plan examples/chapters --book 123 --from 1 --to 1 --mode draft --out serial.job.json
fanqie-publish-cli report serial.job.json --json
```

`run serial.job.json --confirm` 执行或续跑任务。`resolve serial.job.json --chapter 1 --as done` 用于已在后台人工核实的待确认章节。新任务在生成计划时绑定当前账号目录、后台与作品。已有旧任务如果还没有绑定账号目录，首次执行时绑定。任务文件保存正文、排期、校验指纹和逐章进度，由 CLI 维护。要改正文或排期，请重新运行 `plan` 并指定新的输出文件。将报告另存时使用不同文件名，例如 `report serial.job.json --json > report.json`。

`plan`、`run`、`report`、`resolve` 成功时的 `--json` 使用同一份摘要格式。上述示例在执行发布前的报告如下：

```json
{
  "version": 1,
  "book": "123",
  "mode": "draft",
  "ai": null,
  "origin": "https://fanqienovel.com",
  "chapters": [
    {
      "number": 1,
      "title": "铅字",
      "source": "001.md",
      "characters": 41,
      "status": "pending",
      "scheduledAt": null,
      "evidence": ""
    }
  ]
}
```

`characters` 是正文字符数。`scheduledAt` 为北京时间的 `YYYY-MM-DD HH:mm`，未排期时为 `null`。`evidence` 记录后台核对结果或错误。章节状态包括 `pending`（待执行）、`filled`（已试填）、`drafted`（已存草稿）、`submitted`（已提交）、`scheduled`（已排期）、`skipped`（已匹配并跳过）、`failed`（执行失败）、`submitting`（提交中）、`uncertain`（结果待核对）。

## 账号和作品命令的返回值

所有书号均用 JSON 字符串表示，脚本应保留完整数字。下表使用示例书号。

| 命令加 `--json` | 成功时的标准输出示例 |
| --- | --- |
| `login` | `{"authenticated":true}`。附加 `--book 123` 时还会返回 `"book":"123"`。 |
| `books list` | `{"books":[{"id":"123","title":"钟楼来信"}]}`。空账号返回 `{"books":[]}`。 |
| `books create` 预览最简文件 | `{"status":"preview","book":{"title":"钟楼来信","contractMode":"completed"}}` |
| `books create --confirm` | `{"status":"created","book":{"id":"123","title":"钟楼来信"}}` |
| `books update --confirm` | `{"status":"updated","book":{"id":"123","title":"钟楼来信"}}` |
| `account use 作者甲`、`account rename 新别名`、`account current` 或 `books current` | `{"account":"作者甲","currentBook":null}`。已选作品时，`currentBook` 是含字符串 `id`、`title` 的对象。 |
| `account list` | `{"account":"default","accounts":[{"name":"default","currentBook":null}]}` |
| `books use 钟楼来信` | `{"account":"作者甲","currentBook":{"id":"123","title":"钟楼来信"}}` |

## 线上章节和排期

`chapters list`、`chapters diff`、`drafts update` 和 `schedule list` 都支持 `--book ID` 或账号的当前作品。以下示例中的返回字段均可通过 `--json` 读取。

| 命令 | 返回字段及用途 |
| --- | --- |
| `chapters list --status draft` | `book` 和 `chapters`。每章含 `id`、`number`、`title`、`status`、`statusLabel`、`scheduledAt`。状态筛选可用 `draft`、`review`、`published`、`scheduled`、`rejected`、`unknown`。 |
| `chapters diff ./chapters` | `book` 和 `chapters`。逐章读取 `result`：`same`、`contentChanged`、`bodyUnavailable`、`titleConflict`、`ambiguous`、`numberUnverified`、`localOnly`、`remoteOnly`。重号或同名但章号未知的记录含 `candidates`，平台未提供可核对的正文时标记 `bodyUnavailable`。 |
| `drafts update --chapter 1 --from-file examples/chapters/001.md` | `book`、草稿 `id`、`status`、`before`、`after`。前后版本均含 `number`、`title`、`body`。限同章号唯一草稿，在线预览返回 `preview`，加 `--confirm` 保存后返回 `updated`，内容相同返回 `unchanged`。 |
| `schedule list --days 14 --job serial.job.json` | `book`、`timezone`、`days` 和 `unknownTimes`。每日含日期、`entries`、冲突时刻 `conflicts` 和是否无已知排期 `gap`。条目来源 `online`、`plan`、`both` 分别表示后台、本地计划及两者匹配。 |

排期日历默认从北京时间当日起查 14 天，可用 `--from YYYY-MM-DD` 和 `--days 1…366` 指定范围。省略 `--job` 只读取后台。后台已标记定时但未返回具体时刻的章节列在 `unknownTimes`。

使用 `--json` 时，失败返回非零退出码，并在标准错误输出一行 `{"error":"原因"}`。`run` 的进度也写到标准错误。脚本可先检查退出码，再解析标准输出。

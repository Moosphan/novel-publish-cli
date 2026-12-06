---
name: fanqie-publish
description: 使用 fanqie-publish-cli 管理番茄长篇账号和作品、查询分类代号、建书或修改资料、核对线上章节和本地稿件、修改现有草稿、规划排期和提交章节。
---

# 番茄长篇发布

调用已安装的 `fanqie-publish-cli`，加 `--json` 读取结果。书号和章节 ID 均按字符串处理。需要模板或字段定义时运行 `help json`。CLI 若缺失，按项目 README 安装。

**全局账号与会话。** 登录账号与当前账号由 CLI 全局保存，与稿件目录、项目目录及当前工作目录无关。先运行 `account current` 和 `account list`，已有目标别名就用 `account use 别名` 切换，再用 `books list --headless` 验证缓存会话。`FANQIE_ACCOUNTS_HOME` 是整套全局配置的位置，日常跨项目操作保持一致。`FANQIE_HOME` 仅用于首次导入旧配置。沿用同一账号保存的浏览器类型，首次使用 Chrome 可设置 `FANQIE_BROWSER_CHANNEL=chrome`，成功联网后 CLI 自动记忆。

**旧登录与账号命名。** `account use 新别名` 创建新的独立账号。若目标账号以前登录在 `default` 或其他别名中，先验证那个会话的作品归属，确认后用 `account rename 新别名` 给当前账号重命名，保留 Cookie、默认作品和任务绑定。别名已存在时先分别核对两个会话的归属。连接超时、浏览器目录占用或别名选错时，先诊断网络、进程和全局账号选择。CLI 会从该账号的会话备份恢复缺失 Cookie 与 Local Storage，确认目标会话经平台校验失效后才打开 `login` 由作者认证。

**目标作品。** 用 `books list` 核对书名与 ID，重名时让作者选书号。用户要求设为默认作品时运行 `books use 书号或完整书名`。各账号分别记忆当前作品，单次任务可以显式指定 `--book ID`。

**选分类与活动。** 从 `books options --channel male|female --json` 按频道、阅读或内容标签、具体分组取代号。征文活动需按目标主分类再查一次 `--category 主分类代号`。用 `--search` 缩小结果。离线准备资料加 `--offline`，账号的签约资格和活动用在线结果核对。`activities: null` 表示未取得可验证的活动列表。保留历史输入中的有效中文名称，新命令和资料优先传代号。

**建书与补录。** 建书使用作者选择的签约模式（`serial` 或 `completed`）。先运行 `books create --title 书名 --contract-mode 模式`，或读 `--file book.json`。女频悬疑与推理情节的写法为 `--channel female --reading-category fr-category-001 --content-plot ct-plot-118`。JSON 中 `readingTags.category` 是单值，其他阅读组和内容组都是数组。补录使用 `books update --book ID`，只传本次变更的封面、简介、主角或标签组。每个显式标签组包含该组修改后的全部值。更新时从作品核对频道，签约锁定时向作者报告。离线预览后，按用户授权加 `--confirm` 实际提交。资料文件中的相对封面路径从文件所在目录解析。

**核对已有章节。** 用 `chapters list --book ID` 查各分卷及草稿箱，可加 `--status draft` 等状态筛选。用 `chapters diff INPUT --book ID` 检查本地稿与线上章节。`ambiguous` 需核对重号候选，`bodyUnavailable` 只能报告正文尚未核对。作者要求修改现有草稿时，用 `drafts update --chapter N --from-file FILE --book ID` 在线读取前后版本，按授权加 `--confirm` 保存到原草稿。

**规划及发布。** 用 `plan INPUT --book ID --mode MODE --out JOB --json` 创建任务，可加 `--from`、`--to` 指定章号范围。定时提交使用北京时间，指定 `--date YYYY-MM-DD --times HH:mm,HH:mm`。发布和排期需要作者实际声明的 `--ai yes|no`。用 `report JOB --json` 核对计划，或用 `schedule list --book ID --job JOB --days 14` 将同作品定时计划与后台排期合并，报告冲突、空档和时间未知的章节。按授权运行 `run JOB`，存草稿、立即提交和定时提交需加 `--confirm`。

**续跑与回执。** 新计划绑定创建时的账号目录和作品。使用原账号续跑。遇到 `uncertain` 或 `submitting` 时，先核对平台，再用 `resolve JOB --chapter N --as done|retry` 登记结果。建书回执缺失先查作品列表，资料更新回执缺失先查该书的资料和审核状态。

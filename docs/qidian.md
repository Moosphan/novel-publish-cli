# 起点平台使用说明

本页使用兼容命令 `qidian-publish-cli`，等价于 `novel-publish-cli --platform qidian`。

把本地小说稿件提交到阅文作家专区。支持创建起点作品、查看分卷、保存公众章节草稿、立即发布和平台定时发布。排期成功后由阅文服务器执行，本机可以关机。

**验证进度（2026-12-07）**　已核对官方客户端的发布参数和状态值，已用离线模拟后台验证建书、提交、回读和中断恢复。线上只做了未登录的只读检查。真实作者账号的建书、首章审核、排期是否成功仍需验收，平台可能根据账号或作品要求补充资料。

## 安装

需要 Node.js 22 或更高版本。在仓库根目录运行：

```sh
npm ci
npx playwright install chromium
npm link
qidian-publish-cli --help
```

若已安装 Google Chrome，可设置 `QIDIAN_BROWSER_CHANNEL=chrome` 并跳过下载 Chromium。也可直接用 `node bin/qidian.js` 代替命令名。

## 登录并创建作品

```sh
qidian-publish-cli login
qidian-publish-cli books list
qidian-publish-cli books options
```

在浏览器完成阅文登录。最后一个命令显示当前账号可选的起点站点，取得站点 ID 后可查主分类、子分类和编辑组。命令输出均为 JSON。下例中的大写字符串需要换成上一步返回的 ID。

```sh
qidian-publish-cli books options --site SITE_ID
qidian-publish-cli books options --site SITE_ID --category CATEGORY_ID --subcategory SUBCATEGORY_ID
cp examples/qidian/book.json book.json
```

把 `book.json` 里的站点和分类占位符换成实际值，填写自己的书名和简介。如选编辑组，填入 `novelgroup`。所有 ID 使用字符串，避免长整数丢失精度。

```sh
qidian-publish-cli books create --file book.json
qidian-publish-cli books create --file book.json --confirm
qidian-publish-cli chapters list --book BOOK_ID
```

第一条仅预览。第二条会真实建书，返回书号。若提交后连接中断，先用 `books list` 按书名核对结果。第三条显示分卷及已有章节，选用 `isvip` 为 `-1` 的正文卷。作品列表来自同一阅文账号，书号和分卷号应取自目标起点作品。

## 从草稿到排期

稿件可用 TXT、Markdown、目录或 ZIP，一文件一章。文件名或标题行给出章号，如 `001.md` 首行为 `# 第一章 铅字`。工具按章号排序，向后台提交的标题为 `第1章 铅字`。每次计划会把选定的正文、账号、书号、卷号和时间保存到本地任务文件。

```sh
qidian-publish-cli plan ./chapters --book BOOK_ID --volume VOLUME_ID \
  --mode schedule --date 2030-01-20 --times 08:30,20:30 --from 1 --to 4 --out serial.job.json
qidian-publish-cli run serial.job.json
qidian-publish-cli run serial.job.json --confirm
qidian-publish-cli report serial.job.json
qidian-publish-cli schedule list --book BOOK_ID
```

日期和时间按北京时间，换成实际的未来日期。例中四章依次分配到两天的四个时段。`plan` 和不带 `--confirm` 的 `run` 均可离线使用。带 `--confirm` 才向平台写入，`schedule list` 读取平台上仍处于定时状态的章节。

- `--mode draft` 只存草稿。
- `--mode publish` 先保存新章，按返回的章节 ID 发布并回读。后台状态 `2` 为已发布，`3` 为审核中。
- `--mode schedule` 在提交时指定平台定时状态和时间，只在回读状态为 `5` 且时间吻合时登记完成。
- 默认新建章节，已有同名章时停止。若先存了草稿，取草稿任务报告中的 `ccid`，在新的单章发布或排期计划上加 `--draft-id CCID`。工具会核对远端草稿的书号、卷号、标题和正文，再提交同一章。重复运行同一计划会跳过已完成项。
- 连接中断后可重新运行原任务。工具会先核对已保存的章节 ID 或同名稿件，以及书号、卷号、标题和正文。若上次提交结果仍有歧义，请先在作家专区核对。仅在确认需要重试时加 `--retry-uncertain --confirm`。后台改动过正文、状态或时间会导致核对停止。

首次操作可只选一章（如 `--from 1 --to 1`），在后台核对正文、分卷、审核和排期。工具当前面向普通长篇的公众章节，VIP 卷不开放写入。

## 账号与测试

`login`、查询和 `plan` 都支持 `--account 作者甲`。任务绑定建计划时选择的别名。`QIDIAN_HOME` 可覆盖默认目录 `~/.qidian-publish-cli`。会话文件权限为 0600，重新登录会更新该别名的会话。任务文件包含未发表的正文，默认也以 0600 权限保存。

```sh
npm test
```

## 调研依据

- 命令结构沿用番茄 CLI 的 `login / books / plan / run / report`。稿件解析和北京时间排期复用通用模块的 MIT 实现，保留版权声明。[fanqie-publish-cli](https://github.com/Moosphan/novel-publish-cli)
- 起点的发布入口是阅文作家专区。登录使用 Playwright 打开的官方页面，业务请求使用该账号的同源会话。2026-12-07 实际访问作品列表、建书站点和分卷列表时，三处均返回未登录业务码 4001。[阅文作家专区](https://write.qq.com/portal/dashboard/books)
- 建书、站点和分类字段参考稿脉记录的作家专区流程。另一个项目 Novel_auto_publish 展示了网页点击发布的实现；它允许按页面跳转判成功，也会将草稿归档。本工具按远端章节状态核对结果。[稿脉接口记录](https://github.com/MYTPONS/draftvein/blob/main/docs/authorwrite-bridge.md) · [网页发布参考](https://github.com/rundust1-design/Novel_auto_publish/blob/main/publish.py)
- 原生定时依据为阅文官网提供的 Linux 客户端。核查的安装包 SHA-256 为 `fd8a27c42219d50804070888d5eb737d0a9bdad041a4397db56c1e4ae4136185`，内部应用包版本为 **5.26.1**。其发布界面将定时时间序列化为 `YYYY-MM-DD HH:mm`，在 `publishChapter` 表单传 `status=5` 和 `publishtime`。普通公众章使用 `chaptertype=-1` 和公众卷的 `vipflag=-1`。这是该版本客户端的实现，阅文未在这些来源中承诺第三方接口兼容性。[作家助手官方下载](https://zuojia.write.qq.com/)

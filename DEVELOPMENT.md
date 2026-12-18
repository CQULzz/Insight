# 见微的构建、测试和同步服务

日常阅读直接安装发行包即可。以下命令供维护者使用。项目从空目录实现。1.4.2 发行包不含示例公告、预置关注词、测试问答或个人资料。全新资料库的个人记录和待传队列都为空。源码归档含合成测试夹具，不含真实对话、设备身份、OAuth 凭据、API Key、论文 PDF 或资料库。

## 编译与运行

构建环境为 Ubuntu 22.04.5 amd64，Node.js 24.24.0，Electron 45.8.1。依赖版本用 `package-lock.json` 锁定。正式包无需额外安装 Node.js。

```bash
npm ci
npm run lint
node scripts/prepare-mt.mjs
npm test
npm start
```

`node scripts/prepare-mt.mjs` 在构建缓存中准备离线翻译运行时。首次运行需要从 npm、GitHub 和 Hugging Face 下载运行库、许可证及量化的英中翻译模型，按固定版本和 SHA-256 校验模型。打包时自动执行，日常使用无需联网下载。Ubuntu 与 Windows 各自只携带本平台 x64 运行库，许可见安装目录的 `resources/mt/NOTICES.txt`。开发启动和打包应使用同一个 `PL_TOOLS`。

`npm start` 会先编译渲染层并检查本地翻译依赖。构建时从 npm 和 Electron 官方发行源取得依赖。若只想跑单元测试，可设 `ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci`。`npm run build` 会重新生成本目录内的 `dist/`。

在 Linux 上跨平台构建发行包需要 curl、unzip、dpkg-deb、NSIS 3 和 7-Zip。安装好这些命令后执行

```bash
PL_PORTABLE=1 npm run package -- both
```

支持的目标是 `ubuntu`、`windows`、`both`。产物默认到 `release/`，可用 `PL_OUT` 改写。构建缓存默认位于 `~/.cache/insight-build-v1`，可用 `PL_TOOLS` 指定一个仅用于构建见微的目录。脚本会重建其中的 `stage` 子目录。它从 Electron 官方 GitHub Release 取得 x64 运行时 ZIP，与 npm 包中的 SHA-256 清单核对，再生成 ASAR、图标、第三方说明和安装器。Windows 启用嵌入的 [ASAR 完整性检查](https://www.electronjs.org/docs/latest/tutorial/asar-integrity)。两端关闭 RunAsNode、NODE_OPTIONS 和命令行主进程调试。发布者代码签名需另行安排。

## 同步源码与发布安装包

[项目仓库](https://github.com/CQULzz/Insight) 的正式分支为 `main`。完成更新并测试后，检查待提交差异，只提交相关源码和文档。推送后以 `git ls-remote origin refs/heads/main` 核对 GitHub 和本机的提交号。发布安装包不需要修改用户的资料库或部署云服务。

维护电脑的本地 Git 钩子只对经过检查的 `main` 提交执行普通推送，不会自动暂存文件。其他电脑克隆仓库后需自行推送。可在当前仓库使用 `git config --local insight.autopush false` 关闭钩子自动推送。钩子报告失败时本地提交仍保留，检查并解决原因后再同步。

正式发版时，先更新版本和文档，构建并测试两端安装包。确认远端包含要发布的提交后，创建同版本的 Git 标签，推送标签并准备公开的更新说明。下面的命令在项目根目录运行，需要 GitHub CLI 有目标仓库的写入权限。

```bash
VERSION=$(node -p "require('./package.json').version")
git tag -a "v$VERSION" -m "见微 Insight $VERSION"
git push origin "refs/tags/v$VERSION"
node scripts/github-release.mjs --dir release
node scripts/github-release.mjs --dir release --notes release/notes.md --publish
```

默认只在本地计算安装包校验值。指定 `--publish` 才会核对远程标签、建立草稿并逐个上传 Windows 安装包、免安装 ZIP、Ubuntu DEB 和 SHA256SUMS.txt。脚本会比对 GitHub 返回的附件状态、大小和 SHA-256，通过后公开发行版。上传中断后可重跑最后一条命令，已核对的附件会被跳过。若同名文件与本地不同，脚本会停止，不会自动覆盖。请勿重复创建已有标签。

## 测试

`npm test` 覆盖机器人公告筛选、Crossref 期刊和会议记录、DOI 去重、PDF 关联、预览与入库、SQLite、AI 协议、备份和本地 workerd / Miniflare。它使用临时目录，GitHub 和模型服务返回值均为模拟，不需要真实密钥或云端写权限。`tests/cloud.test.cjs` 包含多写入者切换、跨库去重、配额、丢回执、重启、分片、两库已满后接入第三个模拟库以及可选 R2。仅在本地调整容量计数，不要在有真实用户数据的库里模拟满库或清空游标。

桌面自动化使用 Playwright 运行开发版 Electron。先执行 `npm ci` 和 `npm run build`。在可联网的 Linux 测试环境安装 Xvfb、xauth、中文字体并设置独立测试目录。本机导入回归使用独立的公开英文论文 PDF。请预先将环境变量 `PL_TEST_PDF` 指向至少 9 页、带可检索文字层的测试文件，正文应多次出现英文单词 `the`。文件不随软件分发。

```bash
export PL_TOOLS="$(mktemp -d)"
test -r "$PL_TEST_PDF" || exit 1
node scripts/prepare-mt.mjs
for suite in desktop-archive desktop-venue desktop-layout desktop-chinese acceptance desktop-brief desktop-brief-scope desktop-auto-translation desktop-bilingual desktop-published desktop-pdf desktop-sync desktop-ai desktop-codex offline search-keyboard network
do
  xvfb-run -a -s "-screen 0 1800x1150x24" node "tests/$suite.cjs" || exit 1
done
```

桌面脚本使用各自的临时用户目录，截图默认位于 `$PL_TOOLS/shots`，可用 `PL_SHOTS` 指定其他位置。

- `desktop-archive` 覆盖整期补查、作者录用来源、失败保护及重启后无额外请求。用模拟网络计数器验证切换来源、切换论文、重复保存、恢复网络及唤醒。
- `desktop-venue` 用独立资料库和模拟 arXiv、Crossref 数据，核对中文题名下的刊会名称、来源链接、换篇时迟到的结果、录用与发表的区别、本机导入的 DOI 授权、未入库和离线重启。`tests/venue.test.cjs` 覆盖解析、歧义、缓存、错误和退避。
- `desktop-layout` 使用合成公告、示例解读和示例问答，验证选文、专注阅读和论文助手切换，核对滚动位置、草稿、主要百分比与回答引用格式。在 380 到 1500 像素之间取十档窗口宽度，检查工具栏、菜单、窗口按钮和侧栏是否重叠。另测深色主题和窄窗口键盘导航。可将 `INSIGHT_LAYOUT_FIXTURE` 指向只含公开论文的 JSON 文件，字段为 `day`、`papers`、按论文编号索引的 `titles` 和 `briefs`。该文件不随源码分发。

- `acceptance` 默认使用当期公告。真实匹配不足两篇时改用合成 Atom 夹具，也可设 `INSIGHT_FIXTURE=synthetic` 强制使用夹具。根据日志中的 `input` 区分真实公告和模拟输入。`search-keyboard` 用合成公告验证旧缓存迁移、检索和快捷键。
- `offline` 首先验证新安装离线时无公告、个人记录和待传内容，再联网获取当期匹配结果，断网复读。脚本依次尝试前三篇的真实 arXiv PDF，核对预览不入库、收藏后入库和断网重启后的页数。当期没有匹配或前三篇均无可下载原文时，这项联网测试无法完成。
- `network` 检查 arXiv 官方 Atom、RSS、可用的原文页面、已部署同步服务的公开健康状态与 GitHub 设备流入口。脚本不批准账号授权，不打印设备码。`desktop-sync` 使用两个独立的 Electron 资料库连接本地 workerd，模拟 GitHub 设备授权。
- `desktop-brief` 使用隔离库和模拟模型，验证自动速览、可见列表更新、无效响应重试、离线复开与精读优先。`desktop-brief-scope` 用合成期刊与会议记录检查快速切换、被动预览和手动 PDF 总结。`desktop-auto-translation` 验证翻译路由和断网恢复。`desktop-bilingual` 默认获取当期论文，也可用 `INSIGHT_PAPER_FIXTURE` 指向单篇公开论文的标准化 JSON 文件进行离线复测。
- `desktop-ai` 创建临时资料库并加入一篇合成论文，拦截模型与回答请求，验证 Astra 默认档位、账号未列出所选模型时不自动更换、语言偏好、流式问答、结构化解读、单独指定的总结模型和重启恢复。等待一分钟触发真实定时器，API 响应均为合成数据。`bash tests/keyring-isolated.sh` 在独立 D-Bus 和 GNOME 密钥环中验证凭据，依赖 dbus-run-session、gnome-keyring 和 Xvfb。

要单独检查机器人筛选、正式发表记录、预览隔离、历史缓存迁移和模型参数，可在安装依赖、编译渲染层后运行

```bash
node --test --test-concurrency=1 tests/robotics.test.cjs tests/published.test.cjs tests/browsing.test.cjs tests/ai.test.cjs
PL_TOOLS="$(mktemp -d)" xvfb-run -a -s "-screen 0 1800x1150x24" node tests/search-keyboard.cjs
```

只回归 Codex 导入时，在同一开发环境执行以下命令。无需配置真实 API Key、Codex 账号或云端服务。

```bash
node --test --test-concurrency=1 tests/codex-*.test.cjs
npm run build
PL_TOOLS="$(mktemp -d)" xvfb-run -a -s "-screen 0 1800x1150x24" node tests/desktop-codex.cjs
```

`desktop-codex` 自建临时 `CODEX_HOME` 和 Electron 用户目录，结束时清理，截图留在测试目录。它通过真实 IPC 和工作线程检查现用与归档日志、取消、关键词补查、窄屏预览、选中导入、日志回看、重复扫描、重启后点击追加、停用自动导入和拒绝手动总结。模拟的 Responses API 只应收到经确认的选中片段。单元测试另覆盖 SQLite 补读、脱敏、逐条授权、加密备份，以及通过本地 workerd / Miniflare 在两份资料库间传递合成问答。以上测试不证明真实 GitHub 登录、Cockpit 转发或 OpenAI 计费请求已成功。

## 项目结构

| 位置 | 作用 |
|---|---|
| `main/desktop.cjs`、`main/preload.cjs`、`main/profile.cjs` | 单窗口、文件对话框、网络代理、IPC 白名单、外部链接限制、凭据隔离与旧版资料库识别 |
| `main/announcements.cjs`、`main/robotics.cjs` | 解析 arXiv 官方 Atom 和 RSS，在本机按标题与摘要判断任务、方向和相关度 |
| `main/published.cjs` | 检索 Crossref 期刊和会议论文、清理书目信息、按 DOI 与标题去重、缓存筛选结果 |
| `main/translation.cjs`、`main/local-mt*.cjs`、`ui/bilingual.jsx` | 在线翻译与本机回退、机器人术语处理、译文缓存及双语排版 |
| `main/data.cjs`、`main/store.cjs` | 公告更新、预览隔离、SQLite WAL、按内容标识 PDF、Markdown 文件 |
| `main/codex.cjs`、`main/codex-worker.cjs` | 导入预览、增量扫描调度、工作线程筛选、GPT 辅助识别与事务写入 |
| `main/codex-scan.cjs`、`main/codex-sqlite.cjs` | 只读解析本机 Codex 日志，按会话补读兼容的 SQLite 历史 |
| `main/codex-detect.cjs`、`ui/codex.jsx` | 敏感信息遮盖、文献匹配、候选核对、补查与授权界面 |
| `main/ai.cjs`、`main/secrets.cjs` | Responses API 流式问答、AI 论文总结、GPT 精读、每日总结调度、证据筛选、系统密钥库 |
| `main/sync.cjs`、`main/backup.cjs` | 加密、持久上传队列、游标、合并和可含 PDF 的备份 |
| `ui/`、`assets/` | 独立界面、论文助手、阅读器、PDF.js、设置、快捷键与图标 |
| `cloud/` | 模块 Worker、D1 schema 和受控部署脚本 |
| `scripts/`、`tests/` | 可复现构建、安装器与测试 |

## 预印本、正式发表论文与文献库

1. `Feed.calendar()` 优先从本机取得公告。无缓存或传入 `true` 手动刷新时合并并发请求，先向 arXiv 官方 [cs.RO Atom](https://rss.arxiv.org/atom/cs.RO) 请求当前公告，失败时可回退到 [cs.RO RSS](https://rss.arxiv.org/rss/cs.RO)。遇到 HTTP 429 则停止本轮请求。每次请求限时 12 秒，正文最多 8 MiB，不携带账号凭据。解析器禁止自定义 XML 实体，不跟随文档内的链接。
2. `announcements()` 读取同一公告日的新增、交叉发布和修订记录，要求含 `cs.RO`、有效编号、标题和摘要。`classifyRobot()` 根据标题、摘要中的平台和任务线索筛选，无人车探索、机器人探索、机器人导航分别对应 `ground`、`explore`、`navigation`。只出现“探索”一词或仅列入机器人学分类不足以入选。每期按去除版本号的 arXiv 编号去重，先按相关度降序，同分时新增或交叉发布优先于修订，再按编号降序排列。规则可能误判，不限制 PDF 或 Codex 导入。
3. 原文摘要保留在 `summary`。结构化解读只展示模型生成的中文总结，旧记录的 `excerpt: true` 摘录和逐句翻译不再用作解读。自动生成的论文总结仅在本机缓存。用户主动生成的 GPT 精读保存在 `analysis` 记录中，参与加密备份和同步。
4. `issues` 保留本机实际收取的所有公告日期，同日刷新会更新缓存。日历从该表读取，无法按任意历史日期回填。首次切换到 `robotics:1` 时在事务中清理旧公告缓存和日期状态，保留个人记录。网络失败时仍可读取本机缓存。
5. 未入库的预览访问与页码保存在 `browsing`，原文及索引也仅留本机。单纯浏览、自动生成论文总结、打开 PDF 或翻页不创建个人文献记录，不进入备份与上传队列。收藏、保存笔记、提问或使用 GPT 精读时，`Store.touch()` 将对应论文及已有预览页码写入个人记录。收到其他设备的同篇入库记录后，清除本机相应的临时浏览状态。直接导入 PDF 或 Codex 问答也会入库。

### 正式发表论文

`Published.read()` 优先返回上次有效结果。无本地记录或手动刷新时，`Published.refresh()` 分别请求 [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/) 的期刊文章和会议论文。请求使用固定的无人车探索主题词和日期范围，不发送用户阅读记录、密钥、笔记或搜索框内容。每类最多 50 条候选，从当前年份减二的 1 月 1 日起检索到本机当天。分类、去重和排序在本机执行。结果取决于出版方提交的元数据和检索排名，不能据此判断是否完整覆盖某一领域或某篇论文的评审状态。

- 只接收刊会、有效出版日期、题名和 DOI 齐全的期刊及会议记录，排除识别出的预印本、勘误、撤稿和无关主题。显示日期尊重原始年月日精度。先按相关度筛选，再按规范化 DOI 或标题去重。预印本与出版检索使用独立缓存，两类来源之间不自动合并。
- 期刊或会议一侧刷新失败时尽量保留这一类型的上次结果。遇到 429 停止后续请求。全部失败时可读上次缓存。正式出版检索不写入 arXiv 的 `issues` 表。
- 正式论文标识为 `pub-` 加规范化 DOI 的 SHA-256。关联原文需要用户主动选择文件。首页可解析出的 DOI 与记录不一致时拒绝关联。文献继续使用原本的出版标识，附件另用 `pdf-` 加内容哈希标识。加密备份和可选 R2 按文件内容去重。用户自行通过 DOI 访问出版方，应用不会绕过全文访问限制。

### 论文首页的发表信息

- `ui/venue.jsx` 在中文、双语和原文模式共用同一条显示逻辑。正式出版记录直接显示原有的刊会名称和日期，点击刊名使用现有 DOI 链接。没有可确认信息时不推测期刊。预印本匹配结果只补充展示，不改写原文标识、日期、BibTeX 和附件。
- `venue` IPC 只取编号、公告日期及缓存和手动请求标志。主进程从公告缓存或个人库重新取得记录。后台只查询正在阅读的公开机器人学预印本，切换过快、私人题录、隐藏的阅读区和被动预览文献库均不发起自动检索。仅有 arXiv 编号的私人讨论可主动按编号查询。
- `main/venue.cjs` 按编号读取 [arXiv 官方接口](https://info.arxiv.org/help/api/user-manual.html)，用公开 DOI 或其返回的公开题名查 Crossref。检索题名时根据规范化题名、第一作者及其他作者核对候选。出版匹配排除预印本、未来日期和无法消除歧义的候选。未找到正式出版记录时，再检查作者的 `arxiv:comment` 和 `arxiv:journal_ref`。明确录用声明经刊会名称和表述校验后单独显示 `accepted`，投稿或否定声明不会按录用处理。具备明确出版年和卷页等证据的作者引文单独标出来源。导入题录和本机 PDF 仅在手动查询时按 DOI 请求，不发送私有题名或正文。
- SQLite 的 `venue_cache` 只在本机使用。已发表、已录用和明确未匹配的结果都不定时过期。旧版 arXiv 未匹配记录缺少 `checkedAcceptance`，首次打开或批量补查时重新识别一次。发现列表通过 `venueHints` 一并返回本地结果。手动保存本期时逐篇补查，没有模型或 PDF 请求。手动更新单篇时，网络失败或证据降级保留先前结果。查询异常不会写成未匹配，离线可复用已有结果。按站点串行请求，同一论文并发请求复用任务。打包时将两个 XML 解析入口分别与 saxes 捆绑。

### AI 论文总结

- 本机偏好 `autoBrief` 默认为开启，通过 `ipc.prefs` 即时保存。阅读器优先使用已有解读或本机缓存。没有结果时，在结构化解读页停留约 700 毫秒才请求问答模型概括论文。切换到原文显示、仅本机翻译、断网或缺少已配置的模型服务时不新发自动请求。
- 自动请求只取当前题名和摘要，生成中文一句话速览和动机、方法、结果、结论与局限四项内容。摘要缺失时，必须由用户手动点“根据 PDF 总结”，才会将相关片段发给模型。原文摘要和 PDF 正文对照保留独立的逐句翻译路径。
- 论文总结与每日问答总结分开控制。前者不读取历史对话，后者由 `autoDigest` 和 `summaryModel` 等偏好控制。论文预览产生的总结缓存不进入备份和同步队列。列表默认跟随阅读语言。`lang=en` 仅显示原题，`lang=zh` 且 `listBrief=true` 时显示 AI 速览。缓存缺失或模型失败时不使用摘要原句填充栏目。

### 中英对照和 GPT

- 本机显示偏好 `reading` 的三个值为 `dual`、`zh` 和 `en`，默认中文。中文模式下，等待或缺失译文时展示中文状态。文献库列表、阅读日志和仅有历史问答的题名走本机缓存与本地推理，不为列表上传。本机偏好 `translation` 默认为 `auto`，选择 `local` 后禁止新的在线翻译请求。该项通过 `ipc.prefs` 即时更新。仅本机模式同时暂停自动生成论文总结，不影响主动问答、手动精读与每日问答总结。
- 在线翻译使用当前设备选定的模型服务与问答模型，可采用轻量推理，不改写精读的推理强度。翻译请求只包含发现页正在浏览的题名、当前论文题名和摘要、正文对照当前页等需要翻译的文字，不添加历史问答，不批量上传文献库或整份 PDF。
- 两种模式都优先复用已有译文。在线优先模式仅对缺失的段落或手动重试的离线译文发起新请求。缺少可用模型服务、断网、超时或服务异常时自动使用本机模型，恢复联网后不会主动重译。本机模型由独立的 Electron 辅助进程在 CPU 上运行，空闲一分钟后释放引擎内存。离线引擎禁止远程加载模型。没有可用译文时保留原文，扫描件需要先做 OCR。
- `translation_cache` 以翻译版本和规范化原文的哈希作为键，缓存保存在本机 SQLite，不写入个人记录、备份或同步队列。相同的并发请求共用一个任务，阅读区优先于列表。译文由机器生成，专业术语、实验条件与公式仍需核对原文。
- 全新资料库的主模型为 [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra)，`reasoning.effort` 默认为 `max`，另可选 `xhigh`、`high`、`medium` 和 `low`。仅对 Astra 6.3 及其日期快照传该参数。自动生成论文总结和在线翻译指定 `low`，GPT 精读保留用户选择的强度。其他模型沿用自身默认参数。保留既有模型偏好，账号模型列表未列出用户所选模型时显示提示，不会擅自改用别的在线模型。
- AI 论文总结、在线翻译、问答、GPT 精读、获准使用 GPT 的 Codex 候选辅助识别和每日总结共用 Responses API 客户端。每日问答总结可单独配置模型。模型列表和模拟协议测试均无法证明某个真实账号有调用权限。

### Cockpit 与 OpenAI 直连

- **选择服务**　`provider` 是本机模型偏好，`openai` 使用直连密钥，`cockpit` 使用本机 Cockpit 客户端密钥。两者独立，凭据和服务选择均排除在资料同步和加密备份之外。Windows 和 Ubuntu 需分别配置，切换服务不改写 Cockpit 的配置。
- **本机配置**　用户在 **设置 → 模型与问答 → Cockpit 本机** 主动连接后，主进程从当前用户的 `~/.cockpit_tools/codex_local_access.json` 读取服务端口和默认启用的客户端密钥。Windows 对应 `%USERPROFILE%\.cockpit_tools\codex_local_access.json`。见微不另存客户端密钥，不把它交给渲染进程。此连接不读取账号凭据或 Codex 对话历史。
- **调用范围**　Cockpit 模式将目的地址限定为 `127.0.0.1`，使用 `GET /v1/models` 和 `POST /v1/responses`。模型列表用于检查连接和列出候选。读取模型列表不需要发送文献材料。AI 论文总结、在线翻译、问答、精读、每日总结和授权后的辅助识别会经 Cockpit 转发给上游，消耗对应额度，日志与保留期限受 Cockpit 和上游服务配置影响。本机翻译与这两个接口无关。
- **排查连接**　确认当前操作系统用户、Cockpit 的 Codex API 服务运行状态、仅本机访问范围以及默认客户端密钥状态。更改端口或客户端密钥后，在见微重新读取模型。测试日志和截图应只记录服务状态、端口、候选型号及脱敏错误，不要打印配置文件、请求头、密钥或用户论文正文。

## Codex 导入边界

- **读取范围**　`CodexImport.scan()` 仅由用户操作触发。根目录按已选目录、`CODEX_HOME`、用户目录下 `.codex` 的顺序确定。工作线程只枚举 `sessions/` 与 `archived_sessions/` 内的 `rollout-*.jsonl` 及限定层数的数字日期子目录，跳过符号链接。兼容 `response_item.message` 与旧版 `event_msg`。只提取用户提问和最终答复，忽略工具、子代理、进度与未完成任务。不会按消息中的路径打开附件。
- **历史库补读**　优先使用同一会话的 JSONL。缺失时，仅从 `state_5.sqlite` 的 `threads` 和 `thread_history_1.sqlite` 的 `thread_turns`、`thread_items` 提取兼容的已完成会话。索引路径只用于比较文件名。连接使用 `readOnly`、`query_only=ON` 和 `trusted_schema=OFF`，禁止扩展，校验固定表名和普通表结构。运行时支持 `setAuthorizer` 时仅允许直接查询指定表。只导入一轮的首条问题及最终答复，模型为会话级标签。未知结构会跳过，不迁移源库。
- **增量与上限**　会话键经哈希处理，JSONL 签名基于文件大小与修改时间，SQLite 签名根据模型及有效问答内容计算。仅无待确认候选的会话会记为已检查，关键词补查不更新检查点。识别规则升级或完整重扫会忽略旧检查点。一次预览最多 1,500 条，问答合计上限为 `12 × 1024²` 个 UTF-16 代码单元。超量候选可分批导入。单行超过 8 MiB、单条提问或回答超过 60 万个代码单元，或扫描文本总量超过 `48 × 1024²` 个代码单元时，部分内容可能跳过。
- **去重与归属**　优先由原始轮次 UUID 派生问答 ID，缺失时使用原提问时间和问题文本。相同 ID 只追加一次，源端后续编辑或删除不会改写已有问答。可关联已有文献，或使用 arXiv 编号作为新文献 ID。其余文献以 `ref-` 加 SHA-256 标识，哈希输入按 DOI、规范化题名、会话键的优先顺序选择并带类型前缀。所选文献和问答在同一 SQLite 事务内保存，复用原有 Markdown、同步和加密备份流程。
- **隐私与模型**　普通扫描不调用模型，只有经过脱敏尝试的候选跨线程返回，其他聊天不持久化。关键词补查在本机匹配脱敏文本。辅助识别经确认后分批发送所选片段，只采纳原片段可核对的字段。自动导入仅限单篇明确匹配且未检出敏感项的候选，固定写入 `allowAI=false`。只有手动导入时明确授权的 Codex 问答会参与后续追问和自动总结。手动总结可一次性确认包含其他完整问答，单独记录 `autoFingerprint` 避免立即重复调度。授权随问答传递，历史原文件、目录、检查点及自动导入偏好仅留本机。

## 升级兼容

新安装采用 Insight 资料目录。新版没有数据库且找到旧版 Paperlight 数据库时，直接沿用原目录，保留 WAL、全文索引与待传记录。沿用原有备份扩展名、认证加密的附加数据、同步协议和服务地址。1.1.0 新增 `ref-*` 文献，1.3 系列新增 `pub-*` 出版记录及其附件关联，早期版本不能识别这些新类型。1.3.2 增加本机 Cockpit 连接，保留原有直连模型偏好。1.3.3 默认在线翻译优先，升级保留本机译文缓存。1.3.4 默认开启 AI 论文总结，保留旧版已保存的 GPT 精读。1.3.5 统一列表、阅读区与 PDF 文字视图的默认中文偏好。1.4.0 引入选文、边读边问和专注阅读三种布局，按论文保留本次运行期间的草稿，沿用原有个人记录和同步格式。1.4.1 移除装饰插图，在论文首页展示期刊或会议信息。1.4.2 增加录用识别和整期离线查询。取消按数量自动删除旧公告、发表查询结果、论文总结及译文。PDF 下载按编号合并并发请求，复用已保存的完整分页索引。两端都应先升级再导入、恢复或同步。两个库同时存在时以新版为先，避免自动覆盖或误合并。`tests/upgrade.test.cjs` 覆盖这些分支。不要直接复制正在使用的 SQLite 主文件来迁移资料。

## 个人云服务

本发行版的公开服务地址由 `main/service-url.cjs` 指定。[健康检查](https://paperlight-b005c81e70.pages.dev/v1/health) 无需凭据。`login` 表示是否配置了登录应用，实际可用性还取决于 GitHub 是否允许设备流。当前服务使用 [Cloudflare Pages 高级模式](https://developers.cloudflare.com/pages/functions/advanced-mode/) 运行模块 Worker，并绑定两个 D1 库。部署 CLI 仅需现有 Pages、D1 和账号访问权限。不会向 GitHub 写入仓库，不会把用户文件部署成网页。

**实际部署与测试范围。** 两个 D1 库和 Worker 已部署，“见微 Insight” OAuth App 已注册、启用设备流并绑定正式服务。真实客户端验证了设备码获取、等待授权和取消。未替用户确认设备或设置同步口令。未开通 R2 或付费服务。1.0.0 使用临时测试会话和模拟容量计数，在同一线上双库验证过并发切库、去重、跨库更新、丢回执后重传及末库达到阈值。1.0.1 在原地址更新了服务并检查入口。1.1.0 的 Codex 问答跨端回归使用本地模拟服务和合成数据，未将个人对话用于线上验证。

**维护 GitHub 关联。** 本项目已有“见微 Insight”，可在本人账号的 [OAuth Apps](https://github.com/settings/developers) 查看，避免重复注册。主页填写 `https://paperlight-b005c81e70.pages.dev/`，回调填写 `https://paperlight-b005c81e70.pages.dev/callback`，启用 **Enable Device Flow**。桌面应用使用 [GitHub 设备授权流程](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps)，只用公开 Client ID，不创建或保存 Client Secret。详情见 [GitHub OAuth App 注册指南](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app)。CLI 读取当前 `gh api user` 的账号数字 ID 作为唯一允许的身份，部署前确认 gh 与 Cloudflare CLI 均登录到预期账号。若已注册，无需新建应用。

**更新原服务。** 维护者在源码目录使用 Node 24 和已安装依赖。下文 `PUBLIC_CLIENT_ID` 代表实际公开编号。默认命令只输出预览。确认项目、账号与当前库数量后，在命令末尾加 `--deploy` 才会生效。

```bash
npm run deploy -- --project paperlight-b005c81e70 --client PUBLIC_CLIENT_ID --count 2
```

更新不会重置现有库。脚本会读取库清单，核对编号连续性，执行 `CREATE ... IF NOT EXISTS` 和 `INSERT OR IGNORE`，只上传 `_worker.js`。临时配置在部署结束后移除。不要在现有项目使用 `--create`。`--without-login` 用于尚未取得公开编号的部署阶段，使用它会关闭新登录入口。

**以后扩容。** 本次授权仅含两个真实 D1 库。下面仅是未来的维护示例，不会随客户端自动执行。收到最后一库提示后，检查账号可用库数和总容量，明确决定扩容才可执行。在服务已启用的情况下保留相同 `--client`、项目名和现有绑定顺序。`--count` 是扩容后的总数。

```bash
npm run deploy -- --project paperlight-b005c81e70 --client PUBLIC_CLIENT_ID --extend --count 3
```

预览确认后追加 `--deploy` 创建缺失的尾部库并重新绑定。下次同步客户端会自动发现新库，原有待传密文不必重建。不要删除、重排或用空库替换旧绑定。使用开通并授权的 R2 时，每次部署还需显式传 `--bucket` 和 `--allow-r2`。本版未开通 R2，没有任何自动开户或付费代码。

## 同步一致性和边界

- 身份绑定为单个 GitHub 账号。设备登录期间 Worker 仅使用 GitHub 访问令牌读取账号身份，返回随机的 90 天应用会话。D1 保存会话哈希。退出时撤销当前设备会话，离线撤销不保证立即成功。
- 首次使用时，客户端用口令和随机盐派生密钥，云端原子写入加密验证信息。新设备验证同一份信息，口令不匹配即停止。密文有随机 IV、认证标签、分段序号及内容校验。加密保护内容，不隐藏用户 ID、事件数量、时间与大小，也不防止云端拒绝服务。
- 每个库使用 D1 批处理和触发器原子判断剩余空间、追加事件和封存。按 [D1 返回对象](https://developers.cloudflare.com/d1/worker-api/return-object/) 的 `meta.size_after` 与保守累计值取较大者，默认安全阈值为 450,000,000 字节。封存后历史库只读业务事件，首库仍承担会话和验证信息。每日行配额不足不会误触发切库。
- 服务按固定顺序检查已写入的密文 UID，写入者不能指定目标库。客户端将待发原始密文落盘，丢失回执后用原 UID 重试。各库分别维护拉取游标，下载后在本机验证、解密并按记录版本合并。对旧记录的更新追加到当前写库。检索在客户端完成，服务端不能按论文内容检索。
- 日志以本机提问日期归档。SQLite 触发器记录需要重写的日期，启动时只修复中断、待写或缺失的文件。Markdown 不是另外的编辑源。客户端以每条记录的逻辑时间和设备标识决定较新版本，冲突时不自动合并两段不同文本。建议定期导出独立加密备份。

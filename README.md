<div align="center">

# ✒️ 立马签 · QuickSign

**免登录、跨端手写与艺术签名合同工具 —— 像在纸上一样，给电子合同签个好字**

[![Online Demo](https://img.shields.io/badge/在线体验-limaqian.ink-1E3A8A?style=for-the-badge)](https://limaqian.ink)
[![License: MIT](https://img.shields.io/badge/License-MIT-2563EB?style=for-the-badge)](./LICENSE)
[![Follow on X](https://img.shields.io/badge/X-@bozhou__ai-000000?style=for-the-badge&logo=x&logoColor=white)](https://x.com/bozhou_ai)
[![GitHub](https://img.shields.io/badge/GitHub-bozhouDev-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/bozhouDev)

[在线体验](https://limaqian.ink) · [核心亮点](#-核心亮点) · [界面预览](#-界面预览) · [AI 一句话签合同](#-通过-ai-skill-使用一句话搞定合同签字) · [Docker 一键部署](#-本地开发与-docker-一键自部署) · [安全与隐私](#-安全与隐私设计)

</div>

---

## 💡 为什么做「立马签」？

日常工作中经常需要签署各类电子合同、NDA、合作协议。以前每次签字都特别折腾：得先把合同打印出来，找支笔手写签名，再掏出手机拍照或扫描，最后拼回 PDF 发给对方——**既繁琐又低效，还容易把好好的文档拍得歪歪扭扭**。

市面上的在线签字工具大多要注册登录、买套餐、上传实名认证，或者把 Word 文档转得面目全非。于是我做了 **「立马签 (limaqian.ink)」**，希望把「签一份电子合同」回归到最顺手的样子，提供两种方式：

1. **直接用网站（[https://limaqian.ink](https://limaqian.ink)）**：打开即用，免注册登录。电脑端上传 PDF / Word 精确落框，既可以扫码到手机用手指流畅手写，也可以直接输入名字一键生成好看的 **「艺术签名 / 一笔签」**，实时同步回桌面微调，无损导出原版式 PDF / Word（`.docx`）。
2. **交给 AI 助手来做（内置 Agent Skill：`skill/quick-sign/`）**：把合同路径丢给支持 Agent Skills 的 AI 助手，AI 自动上传合同、结合渲染图与文本坐标精准识别签字栏与日期栏、填好日期和姓名、直接吐出手机签字二维码；你签完说一句「导出并销毁」，AI 自动拉回原目录并清理云端——**真正做到一句话让 AI 帮你搞定合同签字**。

---

## ✨ 核心亮点

- **✍️ 电脑落框 · 手机手写 · 实时同步**：电脑大屏浏览多页合同并放置签名框、日期框、文本框、勾选符（`✓`）；手机扫码直达压感笔锋画布（支持横屏大画布、双签名槽位如主签名 + 缩写 Initials、局部放大核对落点防签错），提交瞬间通过 SSE 实时同步回电脑工作台。
- **🎨 内置 6 款书法艺术签名 / 一笔签**：不方便手写或觉得手写不好看？电脑端与手机端均支持输入姓名（中/英/中英混排，1–20 字）实时预览并一键生成高颜值签名，支持纯黑 / 签字深蓝双墨色、贝塞尔变宽连笔拖尾开关、以及倾斜度 / 字距 / 笔锋粗细微调：

| 预设风格 | 定位标签 | 风格说明 |
| :--- | :--- | :--- |
| **一笔签** | 推荐 · 一气呵成 | 狂草连笔起势，首字放大错落，收尾回锋一气呵成 |
| **潇洒连笔** | 灵动行草 | 行草字势连贯飘逸，高低错落有致，末笔轻盈提锋 |
| **商务行书** | 合同首选 | 行书结构干练挺拔，端庄清晰易辨，适合正式签署 |
| **豪迈毛笔** | 大气磅礴 | 浓墨毛笔书风，首字沉稳大气，笔画饱满顿挫有力 |
| **飘逸星签** | 锋芒舒展 | 凌厉上扬斜势与修长字态，搭配飘带回锋极富张力 |
| **花体花签** | 优雅花体 | 欧美铜版花体优雅流畅，中英混排自动衔接连笔书风 |

- **📄 无损原版式导出（PDF & Word）**：
  - **PDF 导出**：保留原文档矢量文字与清晰度，直接叠加高分辨率签名图层与嵌入式 CJK/Latin 文本。
  - **Word (`.docx`) 导出**：通过原生浮动锚点图层（`wp:anchor`）精确叠放，原合同段落、表格、页眉页脚与分页纹丝不动（支持 `.docx` 与 `.doc` 自动标准化）。
  - **留空安全**：内容为空的日期/文本框导出时自动忽略，绝不在合同上残留空白框线。
- **🤖 原生 AI Agent Skill 闭环 + 本机签名库**：内置零依赖 Node.js CLI（`skill/quick-sign/`），支持任何支持 Agent Skills 的 AI 工具直接调用，实现自动识位、终端二维码签字、增量微调与无损回传；还支持将常用手写签名与签署资料保存在本机 `~/.quicksign/`（与 Skill 及 Git 仓库完全隔离），下次签合同经你确认即可免扫码一键复用。
- **🔒 免登录与零云端历史留存**：无需账号、云端不沉淀历史签名库（网页端本机浏览器缓存与 Skill 本机签名库均为**显式同意 Opt-in**、仅存本机、随时可清）、双 Token 权限隔离、纯本地离线字体零外链、24 小时自动物理销毁并支持一键立即销毁。

---

## 🖼️ 界面预览

### 1. 电脑工作台：双槽位签名实时同步与原版式预览

在桌面端自由拖放签名、日期、正楷姓名与勾选符，右侧实时显示签署进度、手机扫码入口与艺术签名入口，确认效果后一键导出 PDF / Word。

![电脑工作台签署效果](docs/images/desktop-contract-signed.png)

### 2. 电脑端一键生成艺术签名

无需掏出手机，直接在电脑工作台输入姓名即可实时预览 6 款书法风格、切换黑笔/签字深蓝、开关连笔拖尾并一键应用到主签名或第二签名。

![电脑端艺术签名生成器](docs/images/desktop-art-modal.png)

### 3. 手机端：手写签名 & 艺术签名一笔签自由切换

扫码打开即用，顶部可在「手写签名」与「艺术签名」间一键切换；生成或手写完成后还会展示合同签字栏局部放大预览，防止签错甲乙方或压字。

<p align="center">
  <img src="docs/images/mobile-art-one-stroke.png" alt="手机端艺术签名一笔签" width="380" />
</p>

---

## 🌐 方式一：直接使用网站

直接访问在线版本：**[https://limaqian.ink](https://limaqian.ink)**

1. **上传合同**：拖入 `.pdf`、`.docx` 或 `.doc` 文件（单文件最大 25 MB、最多 100 页）。
2. **放置控件**：在合同对应页面点放「手写签名框」「日期框」「自由文本框」或「勾选符 ✓」，日期支持一键填今天。
3. **手机手写、生成艺术签名或复用本机缓存**：
   - 用手机相机 / 微信扫右侧二维码流畅手写并核对落点；
   - 或直接点「直接生成艺术签名」，输入姓名挑选「一笔签 / 商务行书」等风格一键上合同；
   - **可选本机浏览器缓存（Opt-in）**：默认**不自动保存**历史签名；仅当你主动点击「存到本机浏览器」或勾选保存复选框时，才将透明 PNG 缓存在当前浏览器 `localStorage`（最多 5 个，按最近使用 LRU 自动淘汰，支持单个删除或一键清空），下次可直接点击一键复用，数据绝不上传云端持久化。
4. **导出并清理**：下载已签 PDF 或 Word（`.docx`），完成后可点击右上角「立即销毁云端文件」，或等待 24 小时后系统自动物理清除。

---

## 🤖 方式二：通过 AI Skill 使用（一句话搞定合同签字）

仓库内置标准 Agent Skill 目录 [`skill/quick-sign/`](skill/quick-sign/)，包含完整的操作规范 [`SKILL.md`](skill/quick-sign/SKILL.md) 与**零外部依赖的 Node.js 20+ CLI** [`scripts/quicksign.mjs`](skill/quick-sign/scripts/quicksign.mjs)（内置纯 JS ISO/IEC 18004 二维码终端渲染器）。

### 1. 安装 Skill 到你的 AI 助手

支持 Claude Code、Codex、Cursor、Antigravity / Orca 等所有遵循 Agent Skills 规范的工具：

```bash
# 克隆仓库后，将 skill/quick-sign 复制（或软链接）到你的全局 skills 目录
mkdir -p ~/.agents/skills
cp -r skill/quick-sign ~/.agents/skills/quick-sign

# 如果你使用 Claude Code，也可以链接到 ~/.claude/skills/
mkdir -p ~/.claude/skills
ln -s ~/.agents/skills/quick-sign ~/.claude/skills/quick-sign
```

### 2. 配置服务地址

CLI 默认连接本地 `http://127.0.0.1:8000`。如果要直接使用官方线上服务或你自部署的域名，只需设置环境变量 `QUICKSIGN_API_URL`（或在命令中传 `--server <url>`）：

```bash
export QUICKSIGN_API_URL="https://limaqian.ink"
```

### 3. 一句话让 AI 帮你签合同

现在你可以直接跟 AI 助手这样对话：

> 「帮我签一下桌面上的 `合作协议.docx`，我是乙方，日期填今天，正楷姓名填林清晏。」

AI 会自动按 `SKILL.md` 完成整套闭环：
1. **上传、缓存渲染图并只读检测本机签名库**：调用 `quicksign.mjs upload` 上传合同、拉取每页预览图与文本块坐标，同时只读检查 `~/.quicksign/` 中已保存的本地签名与常用签署资料（目录不存在时绝不自动创建）。
2. **身份确认与复用询问（绝不静默代签）**：若本机已有保存签名，AI 会主动询问本次是**直接复用本机签名（免扫码）**还是**扫码重新手写**；如有保存常用资料（姓名/邮箱/地址等）也会先确认是否沿用。
3. **图文双核验精准落位**：AI 结合读图能力与文本坐标，确认甲乙方栏位、首页生效日期、勾选框与末页签字栏，严格避免遮挡标签或越界。
4. **免扫码直签或终端二维码手写**：选择复用时调用 `signatures apply` 直接注入透明签名并返回工作台微调链接；选择手写时调用 `set-fields --qr` 输出可扫描的终端二维码、手机签字链接和电脑工作台链接。
5. **增量修改不丢笔迹**：如果你补充说「把地址也加上，签名框往右挪一点」，AI 使用 `--patch` 增量更新，绝不覆盖你已写好的手写签名。
6. **按需保存签名、无损拉回本地并销毁云端**：新签完成后，AI 会在销毁前询问是否将签名保存到本机（支持 `export --save-slot` 先存再销）；随后将 `{原文件名}-已签署.pdf` / `{原文件名}-已签署.docx` 保存回原目录（自动防覆盖，绝不篡改原合同），并按你的确认物理销毁云端会话。

### 4. 本机签名库与常用资料复用（`~/.quicksign/`）

Skill 的本地签名库与常用签署资料默认独立存储在用户主目录 **`~/.quicksign/`**（可通过 `QUICKSIGN_HOME` 环境变量或 `--vault-dir` 覆盖），与 Skill 代码目录及任意 Git 仓库完全隔离，升级 Skill 不丢失、也绝不会误提交到仓库：

- **`~/.quicksign/signatures/`**：存放透明背景 RGBA PNG 与 `index.json`，支持多签名管理、主签名（槽位 1）与第二签名/缩写（槽位 2）独立默认、SHA-256 自动去重，并支持从活跃会话保存（`signatures save`）或直接导入本地 PNG（`signatures import`）。
- **`~/.quicksign/profile.json`**：可选保存常用签署字段（`name`、`name_en`、`email`、`phone`、`address`、`address_en`、`company`、`title`），方便 AI 在你确认后自动填写正楷姓名、邮箱与地址。
- **权限与隐私保障**：目录强制 `0700`、文件强制 `0600`；遵循**双显式同意**（不静默保存、不静默代签）；复用时仅临时上传至当前活跃会话合成导出，随 24 小时 TTL 或立即销毁从服务端彻底清除。

<details>
<summary>查看 CLI 常用子命令速查（需要 Node.js 20+）</summary>

```bash
CLI="node skill/quick-sign/scripts/quicksign.mjs"

# 1. 上传合同并缓存全部页面预览图（同时只读返回 ~/.quicksign/ 签名与资料摘要）
$CLI upload "/abs/path/to/contract.docx" --server https://limaqian.ink

# 2. 全量写入图层并输出终端二维码
$CLI set-fields <session_id> --token <workspace_token> --json @/tmp/fields.json --qr

# 3. 增量新增/修改/删除图层（绝不清空已提交的手写笔迹）
$CLI set-fields <session_id> --token <workspace_token> --patch --json '{"fields":[...]}'
$CLI set-fields <session_id> --token <workspace_token> --patch --delete-ids fld_text_addr

# 4. 查询签署状态与槽位进度
$CLI status <session_id> --token <workspace_token>

# 5. 无损导出到本地（Word 原件支持 pdf,docx；PDF 原件支持 pdf）
#    可加 --save-slot 1 --save-name "默认手写签名" 在 --destroy 前先保存签名到本机
$CLI export <session_id> --token <workspace_token> \
  --format pdf,docx \
  --out-dir "/abs/path/to/dir" \
  --source-file "/abs/path/to/dir/contract.docx" \
  --destroy

# 6. 单独立即物理销毁云端会话
$CLI destroy <session_id> --token <workspace_token>

# 7. 本机签名库管理（~/.quicksign/signatures/，signatures 支持简写 sig）
$CLI signatures list
$CLI signatures save <session_id> --token <workspace_token> --slot 1 --name "默认手写签名" --default
$CLI signatures import "/abs/path/to/my-sig.png" --name "英文手写签" --slot 1
$CLI signatures apply <session_id> --token <workspace_token> [--id <sig_id>] [--slot 1]
$CLI signatures default <sig_id> --slot 1
$CLI signatures delete <sig_id>

# 8. 本机常用签署资料管理（~/.quicksign/profile.json，传 "" 可清除单项）
$CLI profile get
$CLI profile set --name "林清晏" --email "user@example.com" --address "北京市朝阳区"
$CLI profile clear
```

</details>

---

## 🚀 本地开发与 Docker 一键自部署

### Docker Compose 一键部署（推荐）

内置多阶段 [`Dockerfile`](Dockerfile)（自动构建 React 前端 + 安装 Python 3.12、LibreOffice Writer 与 Noto CJK / Latin 字体），开箱即用：

```bash
git clone https://github.com/bozhouDev/limaqian.git
cd limaqian

# 启动服务（默认监听 8000 端口）
docker compose up -d --build
```

如果你通过反向代理（如 Nginx / Caddy / Cloudflare Tunnel）绑定了公网域名，建议配置 `QUICKSIGN_PUBLIC_URL`，让手机扫码二维码自动使用公网地址：

```bash
QUICKSIGN_PUBLIC_URL="https://sign.example.com" QUICKSIGN_PORT=8000 docker compose up -d --build
```

部署完成后访问 `http://127.0.0.1:8000/api/v1/health` 验证状态（应返回 `status: "ok"` 且 `soffice_available: true`）。

### 环境变量说明

| 环境变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `QUICKSIGN_PORT` | `8000` | 服务监听端口（Docker Compose 与 `scripts/dev.sh` 共用） |
| `QUICKSIGN_PUBLIC_URL` | 空（自动按请求 Host 推断） | 对外公网访问地址（例如 `https://limaqian.ink`），用于生成手机签字短链与工作台链接 |
| `QUICKSIGN_DATA_DIR` | Docker: `/data/sessions`<br>本地: `server/data/sessions` | 临时会话与渲染图持久化目录 |
| `QUICKSIGN_SESSION_TTL_SECONDS` | `86400`（24 小时） | 会话自动过期物理销毁时间（秒） |
| `QUICKSIGN_SWEEPER_INTERVAL_SECONDS` | `900`（15 分钟） | 后台过期会话自动清扫周期（秒） |
| `QUICKSIGN_RATE_LIMIT_SESSIONS_PER_HOUR` | `60` | 单 IP 每小时最大创建会话数 |
| `QUICKSIGN_MAX_CONCURRENT_EXPORTS` | `4` | 同时执行的 PDF/DOCX 导出最大并发数 |
| `QUICKSIGN_MAX_FILE_MB` | `25` | 单份合同文件大小上限（MB） |
| `QUICKSIGN_MAX_PAGES` | `100` | 单份合同页数上限 |
| `QUICKSIGN_RENDER_DPI` | `180` | 合同页面预览图渲染 DPI |
| `QUICKSIGN_SOFFICE_BIN` | 自动探测 `soffice` / `libreoffice` | LibreOffice 可执行文件路径（用于 `.doc`/`.docx` 保真转换） |
| `QUICKSIGN_FONT_PATH` | 自动探测系统 CJK 字体 | PDF 文本/日期导出时使用的中英文字体路径 |
| `QUICKSIGN_CORS_ORIGINS` | `*` | 允许的 CORS 来源（逗号分隔） |

### 本地开发运行

**前置依赖**：
- Python 3.11+
- Node.js 20+
- LibreOffice（可选，仅解析/导出 `.doc` / `.docx` 合同需要；macOS 可用 `brew install --cask libreoffice`）

```bash
# 1. 初始化后端虚拟环境并安装依赖
python3 -m venv server/.venv
server/.venv/bin/pip install -r server/requirements.txt

# 2. 一键同时启动 FastAPI 后端（:8000）与 Vite 前端热更新服务（:5173）
./scripts/dev.sh
```

运行单元测试：

```bash
# 后端 API & 引擎测试
server/.venv/bin/pytest server/tests

# AI Skill CLI 单元测试
node --test skill/quick-sign/tests/quicksign.test.mjs

# 前端类型检查与生产构建
cd web && npm run build
```

---

## 🔒 安全与隐私设计

合同往往包含敏感商业与个人信息，立马签在架构设计上从第一天就坚持最小留存原则：

- **免登录、零云端历史留存**：不要求注册账号，服务端绝不沉淀用户的个人手写签名档案，每次签署独立会话、用完即走。若需免重签复用，仅提供以下两种**纯本机、显式同意（Opt-in）**方案：
  - **网页端本机浏览器缓存**：默认不自动保存；仅在用户主动点击或勾选保存时写入当前浏览器 `localStorage`（最多 5 个，支持单项删除与一键清空），零云端持久化。
  - **AI Skill 本机签名库（`~/.quicksign/`）**：透明 PNG 与可选 `profile.json` 仅存本机（目录 `0700` / 文件 `0600` 权限，与代码仓库隔离）；遵循不静默保存、不静默代签原则，复用时仅临时上传至当前活跃会话，随 24h TTL 或立即销毁一并从服务端清除。
- **双 Token 权限严格隔离**：
  - `workspace_token`（`wst_` 前缀，192-bit 随机熵）：仅在电脑端工作台或本机 AI Skill 持有，用于管理图层、导出文件与销毁会话。
  - `sign_token`（`sgt_` 前缀，192-bit 随机熵）：扫码到手机的短链只携带 `sign_token`，仅允许读取签字落点预览与提交手写/艺术签名笔迹，无法导出完整合同或触发销毁。
  - 服务端仅按 SHA-256 摘要 + 常量时间比对校验 Token。
- **24 小时自动销毁 + 一键立即销毁**：后台定时清扫器自动物理删除超过 TTL 的会话目录（含原合同、每页渲染图与签名图片）；用户也可随时点击「立即销毁云端文件」立即物理清除，销毁后工作台链接与手机链接均返回 `410 Gone`。
- **纯本地离线字体，零外部外链**：6 款艺术签名所依赖的全部中英文书法字体（流江毛草、龙藏体、鸿雷行书、马善政、志莽行书、Great Vibes、Alex Brush）均通过 npm 离线打包至静态构建产物，**零 Google Fonts / 外部 CDN 请求**，内网离线环境也能完美运行。
- **网站零大模型推理依赖**：服务端本身不调用任何大模型 API，既避免合同正文外泄给第三方模型，也让自部署成本极低（普通轻量云服务器即可流畅运行）。

---

## 🛠️ 技术栈与目录结构

- **前端（`web/`）**：React 18 · TypeScript · Vite 6 · Tailwind CSS · HTML5 Canvas 压感笔迹与贝塞尔艺术签名渲染 · 离线 `@fontsource/*` 书法字体 · SSE 实时同步
- **后端（`server/`）**：FastAPI · Uvicorn · PyMuPDF (`fitz`) · `python-docx` + `lxml` 原生浮动图层合成 · LibreOffice Headless · Pillow
- **AI Skill（`skill/quick-sign/`）**：零依赖 Node.js 20+ ESM CLI · 纯 JS 二维码终端渲染器

```text
limaqian/
├── web/                      # React + Vite 前端工作台、手机手写页与艺术签名引擎
│   └── src/
│       ├── lib/artSignature.ts       # 6 款书法艺术签名与一笔签贝塞尔连笔引擎
│       ├── lib/localSignatureStore.ts # 网页端 Opt-in 本机浏览器签名缓存（localStorage，最多 5 个）
│       ├── styles/artFonts.css       # 离线打包书法字体声明（零外链）
│       └── components/               # 工作台画布、手机画板、艺术签名生成器与本机签名复用条
├── server/                   # FastAPI 后端服务与 PDF/DOCX 无损合成引擎
│   └── app/
│       ├── pdf_engine.py             # PyMuPDF 页面渲染、文本坐标提取与矢量导出
│       ├── docx_engine.py            # Word 原生浮动锚点图层叠加引擎
│       ├── security.py               # 双 Token 权限隔离、限流与并发控制
│       └── store.py                  # 会话持久化与 24h 自动/手动物理销毁
├── skill/quick-sign/         # 标准 Agent Skill（SKILL.md + 零依赖 Node CLI）
├── scripts/dev.sh            # 本地前后端一键联调脚本
├── Dockerfile                # 多阶段生产镜像构建（含 LibreOffice + CJK 字体）
└── docker-compose.yml        # 一键自部署编排文件
```

---

## 📄 开源协议与作者

本项目采用 **[MIT License](./LICENSE)** 开源，欢迎自部署、二次开发、提交 Issue 与 PR！

- **作者**：泊舟（[@bozhouDev](https://github.com/bozhouDev)）
- **X (Twitter)**：[https://x.com/bozhou_ai](https://x.com/bozhou_ai)
- **在线体验**：[https://limaqian.ink](https://limaqian.ink)

如果「立马签」帮你省下了打印、签字、扫描的麻烦，欢迎点个 ⭐ Star 支持一下！

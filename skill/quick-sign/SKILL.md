---
name: quick-sign
description: >-
  Sign PDF and Word (.pdf, .docx, .doc) contracts via QuickSign without altering original document layout.
  Use when the user asks to sign a contract, NDA, or agreement; locate signature/date/name/checkbox fields
  on a local PDF or Word file; generate a phone QR code or signing link for handwritten signing; update or
  add fields to an active signing session; check signing status; export signed PDF/Word files locally; or
  destroy/clean up a cloud signing session. Triggers include "签合同", "帮我签这份合同/NDA", "标好签字位",
  "生成手机签字二维码", "补填日期/姓名/地址", "导出已签PDF/Word", "销毁云端签署文件", "sign this contract",
  "place signature fields", or "export signed PDF/DOCX".
---

# QuickSign 合同签署助手

通过本 Skill 配套的零依赖 Node.js CLI（`scripts/quicksign.mjs`，需 Node 20+）完成「上传合同 → 图文双核验识位 → 放置图层 → 输出手机二维码与电脑工作台链接 → 增量修改 → 拉回已签文件并销毁云端」全流程。

> **服务地址**：默认连接 `http://127.0.0.1:8000`，可通过环境变量 `QUICKSIGN_API_URL` 或每次命令的 `--server <url>` 覆盖。
> 下文 `<CLI>` 均指 `node <本 Skill 目录>/scripts/quicksign.mjs`。

---

## 标准工作流

### 第 1 步：上传合同并缓存每页渲染图

```bash
<CLI> upload "/abs/path/to/contract.docx"
```

- CLI 会自动调用 `POST /api/v1/sessions` 与 `GET /api/v1/sessions/{id}/pages`，并将所有页面预览图下载到本地临时目录（`cache_dir`，如 `/tmp/quicksign-ses_xxx/page-1.png`）。
- 记录返回 JSON 中的 `session_id`、`workspace_token`、`workspace_url`、`mobile_sign_url`、`exportable_formats` 与 `pages`（含每页 `local_image_path` 和 `text_blocks`）。
- 若服务端返回错误（如加密 PDF、超过 25 MB / 100 页或格式损坏），直接把清晰的中文错误原因转告用户并停止，不要重试制造脏会话。

---

### 第 2 步：身份角色确认（防签错甲方/乙方栏）

先根据 `text_blocks` 与首页/末页内容判断用户对应的签署方：
- 个人创作者、自由职业者、顾问、受托方通常对应：**乙方** / **受托方** / **Recipient** / **Receiving Party** / **Contractor** / **Service Provider**。
- 若合同中双方名称与当前对话上下文无法明确区分用户身份，**必须先问一句简短问题**再落框：
  > 「这份合同有甲方和乙方两栏，你签甲方还是乙方？」

---

### 第 3 步：图文双核验与全篇空白项扫描（强制规则）

**严禁仅凭 `text_blocks` 纯文本坐标盲猜落点！** 必须同时完成以下三件事：

1. **查看渲染图片进行视觉核验（MANDATORY）**：
   - 使用读图工具打开以下页面的 `local_image_path`：
     - 所有签字页（通常是末页，以及附件/附表签字页）；
     - 首页及任何包含空白横线（`____`）、日期栏（`Effective Date` / `签署日期`）、表格填空区或勾选框（`□`）的页面；
     - 纯扫描件 PDF（`text_blocks` 为空数组）需直接通过页面渲染图视觉定位全部填写区。
   - 对照图片确认书写区究竟在标签的**右侧**、**正下方**，还是**右侧相邻表格单元格内**。
   - **严禁压字与越界**：
     - 签名框和文本框不得遮盖「乙方（签字）：」「Signature:」「Date:」等标签文字本身；
     - 在甲乙并排签字栏中，必须严格留在目标一方的空白书写区内，绝不越界到对方栏位。

2. **主动扫描全篇空白项**：
   - 除末页签字栏外，主动检查首页、页眉与末页是否存在：
     - **生效日期 / 签署日期**（`Effective Date`、`Date`、`日期`）：根据合同语言选择自然格式（中文合同常用 `2026年12月7日` 或 `2026-12-07`；英文合同常用 `Dec 7, 2026` 或 `2026-12-07`）；用户说「日期填今天」时直接填入当天日期。
     - **正楷姓名**（`Printed Name`、`Name`、`姓名`）：若对话已知用户姓名则直接填入，否则留空或简短确认。
     - **职位 / 公司 / 地址 / 邮箱 / 勾选框**（`Title`、`Company`、`Address`、`□`）：已知项直接填，可选未知项（如 Address）可留空不填或询问用户。
   - **留空安全规则**：QuickSign 导出时会完全忽略内容为空或纯空白的 `date` / `text` 图层（不留边框与文字痕迹），因此不确定的可选字段可放心留空或先不放。

3. **统一归一化坐标系与尺寸参考**：
   - 坐标原点 `(0, 0)` 在页面**左上角**，`x`、`y`、`width`、`height` 均为 `[0.0, 1.0]` 浮点比例，`page` 为从 `1` 开始的整数。
   - 推荐尺寸基准（按页面视觉实际空位微调）：
     - `signature`：`width` 约 `0.18 ~ 0.28`，`height` 约 `0.05 ~ 0.08`，下边缘略压过签字横线一点点使手写体自然；多处主签名共用 `slot: 1`（手机签一次自动填入全部），若合同另需缩写（Initials）则设为 `slot: 2`。
     - `date` / `text`：`height` 约 `0.022 ~ 0.030`，`font_size` 默认 `12`（范围 `10 ~ 24`），`color` 可选 `#000000` 或 `#222222`。
     - `checkbox`：`width` 约 `0.020`，`height` 约 `0.016`，精准居中落在原合同 `□` 框内。

---

### 第 4 步：写入图层并输出交付信息

首次全量设置图层（支持传 JSON 字符串或 `@/tmp/fields.json` 文件，推荐加 `--qr` 直接生成终端二维码）：

```bash
<CLI> set-fields <session_id> --token <workspace_token> --json @/tmp/quicksign-fields.json --qr
```

`fields` JSON 结构示例：

```json
{
  "fields": [
    {
      "id": "fld_date_1",
      "type": "date",
      "page": 1,
      "x": 0.26,
      "y": 0.176,
      "width": 0.18,
      "height": 0.025,
      "value": "Dec 7, 2026",
      "font_size": 12
    },
    {
      "id": "fld_sig_1",
      "type": "signature",
      "slot": 1,
      "page": 4,
      "x": 0.66,
      "y": 0.695,
      "width": 0.22,
      "height": 0.06
    },
    {
      "id": "fld_text_name",
      "type": "text",
      "label": "Printed Name",
      "page": 4,
      "x": 0.66,
      "y": 0.775,
      "width": 0.22,
      "height": 0.025,
      "value": "Bo Zhou",
      "font_size": 12
    }
  ]
}
```

#### 交付输出格式（必须包含以下全部要素）

1. **已定位字段摘要**：按页码清晰列出每个字段（第几页、控件类型、对应标签/槽位、已填内容或留空说明）；
2. **手机签字二维码与直达链接**：把 CLI 输出的 Unicode 字符二维码原样放进普通代码块（```` ``` ````，不改空格与换行）并附上 `mobile_sign_url`；
3. **电脑工作台预览微调链接**：附上 `workspace_url`，明确提醒用户：
   - 可以直接手机扫码手写签字；
   - 也可以随时点开电脑工作台拖动微调框位、改字号或补填字段；
   - 签完后既可在网页直接导出，也可以回复「签好了，帮我导出 PDF（和 Word）并销毁云端」由我直接拉回原目录并清理云端；
   - 会话将在 24 小时后自动物理销毁。

---

### 第 5 步：增量补充或修正字段（绝不覆盖已有手写签名）

当用户后续提出「把地址也加上」「把第 1 页日期改成明天」「删掉地址框」「签名框往右挪一点」时，**必须使用 `--patch`** 做增量更新：

```bash
# 新增或修改指定 id 的字段
<CLI> set-fields <session_id> --token <workspace_token> --patch --json '{
  "fields": [
    { "id": "fld_text_addr", "type": "text", "label": "Address", "page": 4, "x": 0.66, "y": 0.82, "width": 0.26, "height": 0.025, "value": "Beijing, China", "font_size": 11 }
  ]
}'

# 删除指定 id 的字段
<CLI> set-fields <session_id> --token <workspace_token> --patch --delete-ids fld_text_addr
```

- 服务端将手写笔迹（`slots`）与图层坐标（`fields`）独立存储，增量 `PATCH` **绝不会清空用户已在手机端提交的手写签名**，且电脑端会通过实时事件自动刷新。
- 若用户新增了 `slot: 2` 签名框，提醒用户打开同一个 `mobile_sign_url` 补签第 2 槽位即可。

---

### 第 6 步：查询状态、无损导出到本地与云端销毁

1. **查看签署状态**（确认用户是否已在手机端完成对应槽位手写）：
   ```bash
   <CLI> status <session_id> --token <workspace_token>
   ```
   检查 `signing_status` 与 `slots["1"].signed`（及如用到的 `slots["2"].signed`）。若尚未签完，友善提示用户先在手机点击「确认提交」。

2. **导出已签文件到本地原目录（并可选立即销毁云端）**：
   ```bash
   # Word 原件支持同时导出 pdf,docx；PDF 原件仅支持 pdf
   <CLI> export <session_id> --token <workspace_token> \
     --format pdf,docx \
     --out-dir "/abs/path/to/original-dir" \
     --source-file "/abs/path/to/original-dir/contract.docx" \
     --destroy
   ```
   - **格式矩阵约束**：
     - 源格式为 `docx`（含 `.doc` 自动标准化）：可导出 `pdf`、`docx` 或 `pdf,docx`。
     - 源格式为 `pdf`：仅可导出 `pdf`（请求 `docx` 会返回 `400 format_not_supported_for_pdf_source`）。
   - **防覆盖原件保护**：默认另存为 `{原文件名}-已签署.pdf` / `{原文件名}-已签署.docx`；若同名文件已存在或与原件路径冲突，CLI 自动追加 `-2`、`-3` 后缀，**绝对不会覆盖原合同**。
   - **立即销毁**：仅在用户明确要求清理/销毁云端文件时加 `--destroy`，或单独调用：
     ```bash
     <CLI> destroy <session_id> --token <workspace_token>
     ```
     销毁后向用户汇报本地保存路径，并确认云端原件、预览图与签名数据已物理清除（原 `workspace_url` 与 `mobile_sign_url` 均已失效返回 `410`）。

---

## 实用子命令速查

| 命令 | 用途 |
| :--- | :--- |
| `<CLI> upload <file> [--cache-dir <dir>] [--qr]` | 上传合同并缓存全部页面渲染图，输出双链接与 `text_blocks` |
| `<CLI> set-fields <id> --token <wst> --json <json\|@file> [--patch] [--delete-ids a,b] [--qr] [--mobile-url <url>]` | 全量（`PUT`）或增量（`PATCH`）设置图层并可选输出二维码 |
| `<CLI> status <id> --token <wst>` | 查询签署状态、各签名槽位与当前图层列表 |
| `<CLI> export <id> --token <wst> --format pdf[,docx] --out-dir <dir> [--source-file <path>] [--destroy]` | 导出已签文件到本地（不覆盖原件），可选导出后立即销毁 |
| `<CLI> destroy <id> --token <wst>` | 立即物理销毁云端会话 |
| `<CLI> qr <url> [--ec L\|M\|Q\|H] [--no-invert]` | 为任意 URL 渲染可扫描终端 Unicode 二维码 |

## 安全与隐私边界

- **双 Token 隔离**：发给手机签字只给 `mobile_sign_url`（仅含 `sign_token`），不要把 `workspace_token` 混进手机短链。
- **不篡改原件**：永远保留用户本地原合同文件不变，只另存 `-已签署` 新文件。
- **不擅自销毁**：未获用户明确指示前不主动执行 `destroy` / `--destroy`（会话默认 24 小时后自动过期销毁）；导出成功后若用户未提销毁，可顺带问一句「需要我现在帮你立即销毁云端临时文件吗？」。

---
name: quick-sign
description: >-
  Sign PDF and Word (.pdf, .docx, .doc) contracts via QuickSign without altering original document layout,
  with optional local signature vault and signer profile reuse (~/.quicksign). Use when the user asks to
  sign a contract, NDA, or agreement; locate signature/date/name/checkbox fields on a local PDF or Word
  file; reuse a locally saved handwritten signature without scanning a QR code; save/import/list/delete
  local signatures or signer profile info; generate a phone QR code or signing link for handwritten
  signing; update or add fields to an active signing session; check signing status; export signed
  PDF/Word files locally; or destroy/clean up a cloud signing session. Triggers include "签合同",
  "帮我签这份合同/NDA", "标好签字位", "复用上次签名", "用我保存的签名签", "保存我的签名", "查看已保存签名",
  "删除保存的签名", "管理本地签名库", "保存常用签署资料", "生成手机签字二维码", "补填日期/姓名/地址",
  "导出已签PDF/Word", "销毁云端签署文件", "sign this contract", "reuse saved signature",
  "save my signature", "place signature fields", or "export signed PDF/DOCX".
---

# QuickSign 合同签署助手

通过本 Skill 配套的零依赖 Node.js CLI（`scripts/quicksign.mjs`，需 Node 20+）完成「上传合同并检测本地签名库/资料 → 身份与复用确认 → 图文双核验识位 → 免扫码复用或扫码手写 → 增量修改 → 保存签名（可选）、拉回已签文件并销毁云端」全流程。

> **服务地址**：默认连接 `http://127.0.0.1:8000`，可通过环境变量 `QUICKSIGN_API_URL` 或每次命令的 `--server <url>` 覆盖。
> **本地签名库目录**：默认位于用户本机 `~/.quicksign/`（支持环境变量 `QUICKSIGN_HOME` 或 `--vault-dir <dir>` 覆盖），与 Skill 目录及任何 Git 仓库完全隔离。
> 下文 `<CLI>` 均指 `node <本 Skill 目录>/scripts/quicksign.mjs`。

---

## 标准工作流

### 第 1 步：上传合同、缓存渲染图并读取本地签名库摘要

```bash
<CLI> upload "/abs/path/to/contract.docx"
```

- CLI 会自动调用 `POST /api/v1/sessions` 与 `GET /api/v1/sessions/{id}/pages`，并将所有页面预览图下载到本地临时目录（`cache_dir`，如 `/tmp/quicksign-ses_xxx/page-1.png`）。
- 同时以**只读方式**检查本机 `~/.quicksign/`（若目录不存在绝不自动创建），在返回 JSON 中附带：
  - `saved_signatures`：`{ vault_dir, count, defaults: { "1": summary|null, "2": summary|null } }`
  - `saved_profile`：已保存的非空常用签署资料对象（如 `name`、`name_en`、`email`、`phone`、`address`、`address_en`、`company`、`title`），未保存时为 `null`。
- 记录返回 JSON 中的 `session_id`、`workspace_token`、`sign_token`、`workspace_url`、`mobile_sign_url`、`exportable_formats`、`pages`、`saved_signatures` 与 `saved_profile`。
- 若 `saved_signatures.count > 1` 或 `count > 0` 但默认槽位为空，可顺手调用 `<CLI> signatures list` 查看完整本地签名清单。
- 若服务端返回错误（如加密 PDF、超过 25 MB / 100 页或格式损坏），直接把清晰的中文错误原因转告用户并停止，不要重试制造脏会话。

---

### 第 2 步：身份角色确认与签名/资料复用询问（强制同意规则）

先根据 `text_blocks` 与首页/末页内容判断用户对应的签署方，同时结合 `saved_signatures` 和 `saved_profile` 决定提问内容：

1. **签署方角色判断**：
   - 个人创作者、自由职业者、顾问、受托方通常对应：**乙方** / **受托方** / **Recipient** / **Receiving Party** / **Contractor** / **Service Provider**。
   - 若合同中双方名称与当前对话上下文无法明确区分用户身份，必须向用户确认签哪一方。

2. **签名复用询问（MANDATORY — 绝不静默代签）**：
   - 只要 `saved_signatures.count > 0`，**必须明确询问用户本次是复用本地已保存签名，还是重新扫码手写**（仅当用户本轮消息已明确要求「用我保存的签名直接签」时才免问）。
   - 若本地有多个签名（如中文签、英文签、缩写签），简明列出名称与用途供选择。

3. **常用资料复用询问（可选）**：
   - 若 `saved_profile` 非空且合同需要填写正楷姓名、邮箱、电话、公司、职位或地址，一并简短确认是否直接沿用本机已保存的资料。

4. **合并提问减少来回**：若需同时确认角色、签名方式与资料复用，合并成**一句简洁清晰的提问**，例如：
   > 「这份合同有甲方和乙方两栏，你签乙方吗？另外检测到你本机已保存签名「中文常用签」（上次使用 2026-12-08）及常用资料（姓名/邮箱），这次直接复用，还是扫码重新手写？」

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
     - **正楷姓名**（`Printed Name`、`Name`、`姓名`）：用户同意复用 `saved_profile` 或对话已知时直接填入（中文合同优先 `name`，英文合同优先 `name_en`），否则留空或简短确认。
     - **职位 / 公司 / 地址 / 邮箱 / 电话 / 勾选框**（`Title`、`Company`、`Address`、`Email`、`Phone`、`□`）：仅在用户同意复用 `saved_profile` 或对话明确提供时填入，未知可选项可留空或询问用户。
   - **留空安全规则**：QuickSign 导出时会完全忽略内容为空或纯空白的 `date` / `text` 图层（不留边框与文字痕迹），因此不确定的可选字段可放心留空或先不放。

3. **统一归一化坐标系与尺寸参考**：
   - 坐标原点 `(0, 0)` 在页面**左上角**，`x`、`y`、`width`、`height` 均为 `[0.0, 1.0]` 浮点比例，`page` 为从 `1` 开始的整数。
   - 推荐尺寸基准（按页面视觉实际空位微调）：
     - `signature`：`width` 约 `0.18 ~ 0.28`，`height` 约 `0.05 ~ 0.08`，下边缘略压过签字横线一点点使手写体自然；多处主签名共用 `slot: 1`（签一次或应用一次自动填入全部），若合同另需缩写（Initials）则设为 `slot: 2`。
     - `date` / `text`：`height` 约 `0.022 ~ 0.030`，`font_size` 默认 `12`（范围 `10 ~ 24`），`color` 可选 `#000000` 或 `#222222`。
     - `checkbox`：`width` 约 `0.020`，`height` 约 `0.016`，精准居中落在原合同 `□` 框内。

---

### 第 4 步：写入图层并按分支交付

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

#### 分支 A：用户选择复用本地签名（免扫码直签）

1. **写入图层**（无需 `--qr`）：
   ```bash
   <CLI> set-fields <session_id> --token <workspace_token> --json @/tmp/quicksign-fields.json
   ```
2. **直接注入本地签名到对应槽位**（未传 `--id` 时自动使用该槽位默认签名；未传 `--sign-token` 时 CLI 自动用 `--token` 获取）：
   ```bash
   # 应用主签名（槽位 1）
   <CLI> signatures apply <session_id> --token <workspace_token> --sign-token <sign_token> [--id <sig_id>] [--slot 1]

   # 若合同还需要缩写（槽位 2），再应用槽位 2（如本地无缩写签名，则仅针对槽位 2 给手机链接补签）
   <CLI> signatures apply <session_id> --token <workspace_token> --sign-token <sign_token> [--id <initials_id>] --slot 2
   ```
3. **交付输出格式**：
   - **已定位字段与签名摘要**：按页码列出每个字段（含已填入的日期/姓名/资料）及已应用的本地签名名称与槽位；
   - **电脑工作台预览微调链接**：附上 `workspace_url`，提醒用户：
     - 已直接应用本机签名，无需手机扫码；
     - 可先打开工作台链接预览落点、微调框位或字号；如果临时想改手写，也可直接打开手机链接 `mobile_sign_url` 重新手写覆盖；
     - 确认无误后回复「导出 PDF（和 Word）并销毁云端」即可拉回原目录（若用户最初已明确要求「用保存的签名直接签好并导出给我」，可直接进入第 6 步导出，但仍需确认是否销毁云端）；
     - 云端会话将在 24 小时后自动物理销毁。

#### 分支 B：用户选择扫码手写 / 尚无本地签名

1. **写入图层并输出终端二维码**（推荐加 `--qr`）：
   ```bash
   <CLI> set-fields <session_id> --token <workspace_token> --json @/tmp/quicksign-fields.json --qr
   ```
2. **交付输出格式（必须包含以下全部要素）**：
   - **已定位字段摘要**：按页码清晰列出每个字段（第几页、控件类型、对应标签/槽位、已填内容或留空说明）；
   - **手机签字二维码与直达链接**：把 CLI 输出的 Unicode 字符二维码原样放进普通代码块（```` ``` ````，不改空格与换行）并附上 `mobile_sign_url`；
   - **电脑工作台预览微调链接**：附上 `workspace_url`，明确提醒用户：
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

- 服务端将手写笔迹（`slots`）与图层坐标（`fields`）独立存储，增量 `PATCH` **绝不会清空用户已在手机端或本地签名库提交的手写签名**，且电脑端会通过实时事件自动刷新。
- 若用户新增了 `slot: 2` 签名框，优先询问是否复用本地已保存的槽位 2 签名，否则提醒用户打开同一个 `mobile_sign_url` 补签第 2 槽位。

---

### 第 6 步：查询状态、按需保存签名/资料、无损导出与云端销毁

1. **查看签署状态**（确认对应槽位已完成签字）：
   ```bash
   <CLI> status <session_id> --token <workspace_token>
   ```
   检查 `signing_status` 与 `slots["1"].signed`（及如用到的 `slots["2"].signed`）。若尚未签完，友善提示用户先在手机点击「确认提交」。

2. **首次 / 新手写完成后：显式询问是否保存到本地（必须在销毁前！）**：
   - **严格时序红线**：保存签名**必须在 `destroy` 或 `export --destroy` 之前完成**！一旦会话销毁，服务端会物理删除槽位 PNG（返回 `410`），无法再下载保存。
   - 若用户本轮是通过手机/网页刚手写了新签名（而非复用本地签名），在执行销毁前轻声询问一次（绝不未经同意自动保存）：
     > 「需要我把这次手写签名保存到你本机（`~/.quicksign/signatures/`）吗？下次签合同就可以免扫码一键复用，也可以随时删除。」
     （如本轮用户还提供了姓名/邮箱/地址等且尚未保存到 `profile.json`，可顺带问一句是否同时存进本机常用资料。）
   - 用户同意后，可以单独保存：
     ```bash
     <CLI> signatures save <session_id> --token <workspace_token> --slot 1 --name "中文常用签" [--default]
     ```
     或在导出命令中一步完成（CLI 内部会**严格先保存槽位 PNG，再执行 `--destroy`**）：
     ```bash
     <CLI> export <session_id> --token <workspace_token> \
       --format pdf,docx \
       --out-dir "/abs/path/to/original-dir" \
       --source-file "/abs/path/to/original-dir/contract.docx" \
       --save-slot 1 --save-name "中文常用签" \
       --destroy
     ```
   - 如用户同时同意保存个人资料：
     ```bash
     <CLI> profile set --name "张三" --name-en "San Zhang" --email "san@example.com"
     ```

3. **导出已签文件到本地原目录（并可选立即销毁云端）**：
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

## 本地签名库与常用资料管理

当用户直接要求管理本机签名或个人签署资料时，可直接调用以下命令（`signatures` 支持简写 `sig`）：

```bash
# 查看已保存的全部签名（只读）
<CLI> signatures list

# 从本地透明背景 PNG 文件直接导入签名（例如 iPad / Apple Pencil 导出图）
<CLI> signatures import "/path/to/my-sig.png" --name "英文手写签" --slot 1 [--default]

# 切换槽位 1 或槽位 2 的默认签名
<CLI> signatures default <sig_id> --slot 1

# 删除指定签名（同时物理删除本地 PNG 与索引项）
<CLI> signatures delete <sig_id>

# 查看 / 更新 / 清空本机常用签署资料（传空字符串 "" 可清空单个字段）
<CLI> profile get
<CLI> profile set --name "张三" --email "san@example.com" --phone ""
<CLI> profile clear
```

---

## 实用子命令速查

| 命令 | 用途 |
| :--- | :--- |
| `<CLI> upload <file> [--cache-dir <dir>] [--qr]` | 上传合同并缓存全部页面渲染图，输出双链接、`text_blocks` 及本机签名/资料只读摘要 |
| `<CLI> set-fields <id> --token <wst> --json <json\|@file> [--patch] [--delete-ids a,b] [--qr] [--mobile-url <url>]` | 全量（`PUT`）或增量（`PATCH`）设置图层并可选输出二维码 |
| `<CLI> status <id> --token <wst>` | 查询签署状态、各签名槽位、`sign_token` 与当前图层列表 |
| `<CLI> export <id> --token <wst> --format pdf[,docx] --out-dir <dir> [--source-file <path>] [--save-slot 1\|2] [--save-name <label>] [--destroy]` | 导出已签文件到本地（不覆盖原件），可选在销毁前先保存签名槽位，再销毁云端会话 |
| `<CLI> destroy <id> --token <wst>` | 立即物理销毁云端会话 |
| `<CLI> signatures list`（别名 `sig list`） | 列出本机 `~/.quicksign/signatures` 中已保存的签名与默认槽位（只读） |
| `<CLI> signatures save <id> --token <wst> [--slot 1\|2] [--name <label>] [--id <slug>] [--kind signature\|initials] [--default] [--force]` | 从活跃会话下载已签槽位 PNG 并保存到本机（按 sha256 自动去重） |
| `<CLI> signatures import <png_path> [--name <label>] [--id <slug>] [--slot 1\|2] [--kind signature\|initials] [--default] [--force]` | 导入本地透明 PNG 签名到本机签名库 |
| `<CLI> signatures apply <id> --token <wst> [--sign-token <sgt>] [--id <sig_id>] [--slot 1\|2]` | 免扫码将本机签名直接上传到当前会话指定槽位 |
| `<CLI> signatures default <sig_id> [--slot 1\|2]` | 将指定签名设为槽位 1 或槽位 2 的默认签名 |
| `<CLI> signatures delete <sig_id>` | 永久删除本机已保存的签名 PNG 及索引记录 |
| `<CLI> profile get` | 读取本机 `~/.quicksign/profile.json` 常用签署资料（只读） |
| `<CLI> profile set [--name ...] [--name-en ...] [--email ...] [--phone ...] [--address ...] [--address-en ...] [--company ...] [--title ...] [--json <json\|@file>]` | 设置或更新本机常用签署资料（传空字符串 `""` 清除单项） |
| `<CLI> profile clear` | 删除本机 `profile.json` 资料文件 |
| `<CLI> qr <url> [--ec L\|M\|Q\|H] [--no-invert]` | 为任意 URL 渲染可扫描终端 Unicode 二维码 |

## 安全与隐私边界

- **本地独立存储与权限保护**：本地签名 PNG 与个人资料严格保存在 `~/.quicksign/`（目录权限 `0700`，文件权限 `0600`），绝不写入 Skill 代码目录或任何 Git 仓库，升级 Skill 不会丢失、也不会误提交隐私笔迹。
- **双显式同意原则**：
  - 未经用户明确同意，**绝不静默保存**手写签名或个人资料到本地；
  - 每次签新合同时，**绝不静默复用**本地签名或资料，必须先征得用户确认再执行 `signatures apply` 或自动填充。
- **零云端长期留存**：复用本地签名时，PNG 仅临时上传至当前活跃会话以合成导出，随 24 小时 TTL 或立即 `destroy` 从服务器彻底清除，不存在云端账号或持久签名库。
- **双 Token 隔离**：发给手机签字只给 `mobile_sign_url`（仅含 `sign_token`），不要把 `workspace_token` 混进手机短链。
- **不篡改原件**：永远保留用户本地原合同文件不变，只另存 `-已签署` 新文件。
- **先保存后销毁，不擅自销毁**：未获用户明确指示前不主动执行 `destroy` / `--destroy`（会话默认 24 小时后自动过期销毁）；导出成功后若用户未提销毁，可顺带问一句「需要我现在帮你立即销毁云端临时文件吗？」；若用户同意保存本次新手写签名，**务必先完成保存再销毁云端**。

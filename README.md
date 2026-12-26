# 墨纸日报 · ReaderPad Gazette

专为 **墨水屏设备（如汉王 N10 Pro 二代 1860×2480 300PPI）** 打造的黑白报刊风 **AI 学习与个人副屏看板**，内置本地 SQLite 数据层、阅读反馈自进化闭环、多 Agent 纯脚本协作接口与公司/家里双 Wi-Fi 自动发现。

## 核心特性

- **纯黑白高对比报刊排版**：零动画、零过渡、单屏无滚动，适配 `Noto Serif CJK` 印刷质感，内置一键「清残影」反白刷新与实体侧键翻页。
- **AI 科普文章 + 读后评价自进化**：
  - 支持标记 **未读 / 已读**，已读支持一键点选评价：**精读 (`deep`) / 不错 (`good`) / 未理解太难 (`too_hard`) / 太浅 (`too_easy`) / 不好 (`bad`)**。
  - 头版提供快捷反馈条，翻页阅读器末页内置完整评价卡片。
  - 离线点击自动暂存本地队列，联网时自动回补同步至 SQLite；通过 `scripts/db.py feedback-summary --json` 汇总待自进化反馈，驱动后续文章调整主题深度或拆解前置知识。
- **联网每 5 / 10 分钟自动同步**：
  - 支持在看板端切换 5 分钟 / 10 分钟定时同步周期，同时在屏幕唤醒、网络恢复或切换 Wi-Fi 时自动触发增量同步与离线队列回补。
- **纯脚本 SQLite 数据层（零外部依赖）**：
  - 后端（Node.js 22 内置 `node:sqlite`）与脚本 CLI（Python 3 内置 `sqlite3`）共用 `data/readerpad.db`（WAL 模式 + `busy_timeout=5000`）。
  - **今日日程**（`schedule_items`）：支持区分 `AI` 规划与外部个人日程来源，支持按 `source_ref` 幂等 upsert。
  - **TOP 待办与在办任务**（`todos` / `agent_tasks`）：电磁笔勾选待办实时写回 SQLite，并通过 `user_changed_at` / `agent_ack_at` 轻量回执位供 AI 伙伴脚本精准消费。
- **公司 / 家里双 Wi-Fi 无感切换 & 充电常亮**：
  - 前端与 Android 独立全屏 App 均支持**并行探测**多台局域网主机（公司 Wi-Fi / 家里 Wi-Fi / mDNS `.local` / 本地隧道），并在切换 Wi-Fi 时由 Android `NetworkCallback` 自动重探与同步。
  - Android App 监听充电状态（AC / USB / 无线充电），**充电中自动保持屏幕常亮不休眠、不锁屏**，拔电后自动恢复省电休眠。
- **隐私与代码分离**：
  - 所有个人配置（`config.json`）、数据库（`data/*.db`）、个人数据快照、签名密钥（`*.jks`）与编译产物（`*.apk`）均已加入 `.gitignore`，公开仓库仅保留代码与脱敏模板。

## 快速开始

### 环境要求
- **Node.js >= 22.5**（使用内置 `node:sqlite`，零 npm 依赖）
- **Python 3.9+**（使用内置 `sqlite3`，供 `scripts/db.py` 使用）

### 1. 初始化本地配置与启动服务

```bash
# 复制脱敏配置模板并按本机局域网 IP 修改
cp config.example.json config.json

# 初始化 SQLite 数据库
python3 scripts/db.py init

# 启动服务（默认监听 0.0.0.0:8788）
node server.mjs
```

- **Windows**：也可运行 `powershell -ExecutionPolicy Bypass -File .\scripts\start_dashboard.ps1 -EnsureFirewall`（`-EnsureFirewall` 会自动放行入站 TCP 8788，确保同 Wi-Fi 下的墨水屏直接访问；加 `-StayAwakeWhileCharging` 可同步写入 Android 系统级充电常亮）。
- **macOS / Linux**：也可运行 `bash ./scripts/start_server.sh`。

### 2. 公司与家里双 Wi-Fi 使用

1. 在公司电脑与家里电脑分别部署本仓库并创建各自的 `config.json`（填入两台电脑的局域网 IP / mDNS 主机名，例如 `http://192.168.1.100:8788` 与 `http://home.local:8788`）。
2. 在墨水屏端（独立 App 或浏览器）打开右下角 **「主机/周期」**，填入公司与家里主机地址并选择同步周期（5 分钟 / 10 分钟）。
3. 携带墨水屏在公司与家里之间切换 Wi-Fi 时，App 会自动并行探测可达主机并同步离线期间产生的阅读反馈与待办勾选。

### 3. 构建本地 Android 独立全屏 APK（可选）

```powershell
# 构建时自动读取本地（已 gitignore）config.json 注入默认双主机列表，不污染源码
powershell -ExecutionPolicy Bypass -File .\android-app\build_apk.ps1
```

## 纯脚本 SQLite CLI (`scripts/db.py`)

所有命令均支持 `--json` 输出与 `--db <path>` 指定数据库路径：

```bash
# 1. 今日日程（适合日程规划伙伴 / 定时脚本）
python scripts/db.py --json schedule-upsert \
  --date 2026-12-26 --time 09:30 --end-time 10:00 \
  --title "晨间规划与重点确认" --tag "计划" --source ai --source-ref "ai-morning"
python scripts/db.py --json schedule-list --date 2026-12-26

# 2. 待办与墨水屏勾选回读（适合待办执行伙伴）
python scripts/db.py --json todo-upsert \
  --id "todo-1" --text "推进核心里程碑评审" --priority P0 --project "demo" --owner "Agent"
python scripts/db.py --json todo-changes     # 查墨水屏上刚被勾选/取消、尚未确认的条目
python scripts/db.py --json todo-ack --all   # 确认已消费变更

# 3. 伙伴在办任务
python scripts/db.py --json task-upsert \
  --id "task-1" --agent "Agent" --title "原型开发与验收" \
  --status RUNNING --stage "联调中" --assignee "Agent" --project "demo" \
  --detail "已完成主流程开发，待端到端验证"
python scripts/db.py --json task-list

# 4. 文章阅读反馈与自进化汇总
python scripts/db.py --json feedback-summary
python scripts/db.py --json article-upsert ./new_article.json
python scripts/db.py --json feedback-mark-evolved <article_id>

# 5. 双主机私有数据增量导出 / 合并导入（LWW + 软删除）
python scripts/db.py export --out ./data/sync_snapshot.json
python scripts/db.py import ./data/sync_snapshot.json --peer home
```

## HTTP API 概览

| 端点 | 方法 | 说明 |
| --- | --- | --- |
| `/api/health` | `GET` | 主机健康检查与局域网 IP 信息 |
| `/api/edition` | `GET` | 获取完整一期数据（天气、文章及反馈、今日日程、待办、在办任务、每日一签） |
| `/api/articles/:id/feedback` | `POST` | 提交单篇文章未读/已读与评价反馈 |
| `/api/feedback/summary` | `GET` | 获取阅读统计与待自进化文章列表 |
| `/api/todos/toggle` | `POST` | 墨水屏勾选/取消待办（写入 `user_changed_at`） |
| `/api/sync/push` | `POST` | 批量回补离线队列中的阅读反馈与待办勾选（幂等 LWW） |
| `/api/sync/export` / `/api/sync/import` | `GET` / `POST` | 跨主机私有数据快照导出与合并导入 |

## 许可证

[MIT](LICENSE)

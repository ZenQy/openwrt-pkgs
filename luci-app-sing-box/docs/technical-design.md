# sing-box LuCI 应用 · 技术方案

> 状态：已确认，作为第一版实现依据
> 目标平台：OpenWrt 25.12（JavaScript 版 LuCI）
> 前端形态：LuCI 应用页面（包名 `luci-app-sing-box`）

---

## 1. 背景与目标

为 OpenWrt 上的 sing-box 提供一个原生 LuCI 前端，用于查看运行状态、控制服务开关、以及编辑并保存配置文件。

设计目标：

- 只做 sing-box 管理，**不触碰 nftables / 防火墙**。
- 页面精简，第一版只有 **1 个页面**（状态 + 配置合并）。
- 特权操作集中、可控，前端不直接执行命令。
- 失败必须可见，且能看到 sing-box 的**原始 `FATAL` 报错**。
- 改配置可回退（保留最近一次备份并提供恢复入口）。

## 2. 范围

### 2.1 第一版要做

1. 单页面显示 sing-box 版本、运行状态（运行中 / 未运行）。
2. 启用开关（同时控制开机自启与立即启停），走 LuCI 页脚标准按钮。
3. 重启服务按钮。
4. 显示 / 编辑 `config.json`。
5. 格式化（调用 `sing-box format`）。
6. 配置保存（校验 → 备份 → 写入，**不重启**）。
7. 恢复上次备份（校验 → 备份当前文件 → 写回，**不重启**）。
8. 失败时展示 sing-box 的 `FATAL` 原始输出；成功 / 失败均用通知提示。
9. 离开页面直接丢弃未保存的配置改动，不弹窗。

### 2.2 第一版暂不做

- nftables / 防火墙相关操作。
- 配置项可视化表单（仅原始文本编辑）。
- 多版本 / 带时间戳的备份列表（仅保留单份 `.bak`）。
- 独立“检查”按钮（校验在保存时执行）。
- 常驻日志页 / `get_log` / `logread` 日志读取。
- 流量统计、连接列表、订阅 / 节点管理。
- 把 Web UI 面板内嵌到页面。
- 独立的登录 / 权限系统（复用 LuCI 鉴权）。
- 多语言、主题定制。

## 3. 术语与默认假设

以下为**默认假设**，编码前逐项实测确认（见第 11 节）：

| 项              | 默认值                                       |
| --------------- | -------------------------------------------- |
| init 脚本       | `/etc/init.d/sing-box`                       |
| 主配置          | `/etc/sing-box/config.json`                  |
| UCI 配置        | `/etc/config/sing-box`                       |
| sing-box 二进制 | `/usr/bin/sing-box`                          |
| sing-box 数据目录 | `/usr/share/sing-box`（探测命令的 `-D`）   |

术语：

- **运行状态**：sing-box 进程当前是否在运行。
- **启用开关**：UCI 表单字段 `enabled`，同时表示「开机自启」与「立即运行」。
- **页脚保存**：LuCI 页脚标准按钮，只作用于启用开关等 UCI 表单字段。
- **配置保存**：配置区的独立「保存」按钮，校验 → 备份 → 写入，**不重启**。
- **.bak**：最近一次写入前的旧配置备份。

## 4. 总体架构

```
┌─────────────────────────────────────────────┐
│ LuCI JS 前端（浏览器侧）                       │
│  view: sing-box/overview.js                  │
└───────────────┬─────────────────────────────┘
                │ ubus（对象 luci.sing-box）
                ▼
┌─────────────────────────────────────────────┐
│ ucode 后端（rpcd 插件）                        │
│  执行固定命令 / 读写文件 / 调 ubus service     │
└───────────────┬─────────────────────────────┘
                ▼
   sing-box 二进制 · /etc/init.d/sing-box ·
   /etc/sing-box/config.json
```

设计约束：

- 启用开关是标准 LuCI UCI 表单字段（`form.Map('sing-box')` + `form.Flag('enabled')`）；保存 / 保存并应用 / 重置复用 LuCI 页脚标准按钮。
- 配置编辑器**不是 UCI 表单字段**，不参与页脚按钮；配置区有自己的「保存」按钮，直接调用后端 `save`。
- 前端通过 ubus 对象 `luci.sing-box` 调用业务后端；启用状态通过标准 `uci` 对象读写（ACL 同时放行 `luci.sing-box` 与 `uci` 的 `sing-box` 配置），不直接执行命令、不直接读写文件。
- 后端执行命令时路径写死，**不接受用户输入拼接命令**；用户内容一律通过临时文件传入。

## 5. 包结构

```
luci-app-sing-box/
├── Makefile
├── htdocs/
│   └── luci-static/resources/
│       ├── sing-box/helpers.js        # 共享的前端纯函数（可单测）
│       └── view/sing-box/
│           └── overview.js            # 唯一页面（状态 + 配置）
├── root/
│   ├── usr/share/luci/menu.d/
│   │   └── luci-app-sing-box.json     # 菜单项 + 前端 ACL
│   ├── usr/share/rpcd/acl.d/
│   │   └── luci-app-sing-box.json     # 后端 ubus 授权
│   └── usr/share/rpcd/ucode/
│       └── luci.sing-box              # ucode 后端（暴露 ubus 对象 luci.sing-box）
└── docs/                              # 方案、测试说明
```

菜单：一级菜单 `sing-box`（`admin/services/sing-box`），直接指向唯一 view。

## 6. 后端设计（ucode + rpcd）

### 6.1 ubus 对象与方法

对象名：`luci.sing-box`

| 方法             | 入参        | 出参（成功）                      | 说明                                         |
| ---------------- | ----------- | --------------------------------- | -------------------------------------------- |
| `status`         | —           | `{ok, version, running, enabled, panel_port, lan_ip}` | 页面一次性拿全；`panel_port` / `lan_ip` 供“打开面板”按钮使用，不可用时为 `null` |
| `apply`          | —           | `{ok, enabled, running}`          | 读已提交 UCI，同步自启符号链接并 start/stop  |
| `start`          | —           | `{ok}`                            | 立即启动                                     |
| `stop`           | —           | `{ok}`                            | 立即停止                                     |
| `restart`        | —           | `{ok, running}`                   | 重启并复核运行状态；失败时附 `FATAL`          |
| `read_config`    | —           | `{ok, content}`                   | 读取 `config.json`                           |
| `format`         | `{content}` | `{ok, content}`                   | 格式化编辑器内容并返回                       |
| `save`           | `{content}` | `{ok, check_output}`              | 校验 → 备份 → 原子写入（**不重启**）           |
| `restore_backup` | —           | `{ok, check_output}`              | `.bak` 校验 → 备份当前文件 → 原子写回（**不重启**） |

失败时统一返回（见 6.3）。

### 6.2 方法详述

**status**

- `version`：执行 `/usr/bin/sing-box version`，解析版本号字符串。
- `running`：优先通过 ubus `service list` 判断 `sing-box` 是否存在运行实例；失败则回退检查 pidfile。
- `enabled`：读取 UCI `/etc/config/sing-box` 中对应 section 的 `enabled`。

**apply**

- 读取 UCI `/etc/config/sing-box`（`main.enabled`）。
- `enabled=1`：`/etc/init.d/sing-box enable` 后 `start`，并轮询确认进程运行。
- `enabled=0`：`/etc/init.d/sing-box stop` 后 `disable`。
- 后端**不写 UCI**：`enabled` 由前端标准 UCI 表单写入并 commit，避免双重写。
- 启动失败时执行一次前台探测（见 6.2.1），只保留 `FATAL` 行。
- 注意：官方 procd init 在 reload 时只会 `start`，因此关闭开关必须显式 `stop`，不能只依赖 `uci apply`。

**start / stop / restart**

- `start` / `stop` 直接调用 `/etc/init.d/sing-box <action>`。
- `restart`：调用 `/etc/init.d/sing-box restart` → 轮询运行状态；失败时执行前台探测，只保留 `FATAL` 行。

**read_config**

- 读取 `/etc/sing-box/config.json` 原文返回。

**format(content)**

1. 将 `content` 写入临时文件。
2. 执行 `/usr/bin/sing-box format -w -c <tmp>`（就地写回）。
3. 读回临时文件内容返回给前端。
4. 删除临时文件。
5. 说明：只影响编辑器内容，不写入正式配置。

**save(content)**

1. 将 `content` 写入临时文件并 `check`；若校验失败 → 直接返回 `check_failed`，**不写文件**。
2. 备份当前 `config.json` 为 `.bak`。
3. 原子写入正式文件。
4. **不重启**服务，仅返回校验输出。

**restore_backup**

1. 确认 `.bak` 存在，否则返回错误。
2. 读取 `.bak` 内容，按 `save` 的校验与原子写入流程写回正式文件（覆盖前仍先备份当前文件）。
3. **不重启**服务。

#### 6.2.1 运行失败时的 `FATAL` 探测

官方 init 脚本通过 procd 启动 sing-box，`procd_set_param stderr 1` 会把 stderr 送进 syslog，init 脚本本身拿不到这些行；而 `sing-box check` 只做构造、不启动，抓不到端口 / TUN 等运行时错误。因此启动 / 重启失败后，后端会：

1. 确认正式服务确实没起来；
2. 执行 `timeout 5 /usr/bin/sing-box run -c /etc/sing-box/config.json -D /usr/share/sing-box`；
3. 捕获合并输出，只保留含 `FATAL` 的行；
4. 把这些行放进失败结果的 `output`，前端在结论下一行展示。

探测只在正式服务已失败后执行，此时端口通常已释放；探测进程最多存活 5 秒。

### 6.3 错误模型

统一失败返回结构：

```json
{
  "ok": false,
  "error": "not_found",
  "exitcode": 127,
  "output": "…原始命令输出 / FATAL 行…",
  "msg": "未找到 sing-box 命令"
}
```

错误分类：

| error           | 含义                                  |
| --------------- | ------------------------------------- |
| `not_found`     | 命令或文件不存在                      |
| `permission`    | 权限不足                              |
| `timeout`       | 执行超时                              |
| `check_failed`  | `sing-box check` 未通过               |
| `start_failed`  | 启动 / 重启后服务未运行               |
| `invalid_input` | 入参非法（如 content 为空或类型错误） |
| `unknown`       | 其它未分类错误                        |

原则：**保留原始输出**（`output`），不吞错误；运行类失败只保留 `FATAL` 行。

### 6.4 命令与文件访问清单

| 用途     | 命令 / 文件                                                  |
| -------- | ------------------------------------------------------------ |
| 版本     | `/usr/bin/sing-box version`                                  |
| 校验     | `/usr/bin/sing-box check -c <tmp>`                           |
| 格式化   | `/usr/bin/sing-box format -w -c <tmp>`                       |
| 失败探测 | `timeout 5 /usr/bin/sing-box run -c <config> -D /usr/share/sing-box` |
| 启停     | `/etc/init.d/sing-box start\|stop\|restart\|enable\|disable` |
| 运行状态 | ubus `service list`（回退 pidfile）                          |
| 主配置   | `/etc/sing-box/config.json`（读 / 原子写）                   |
| 备份     | `/etc/sing-box/config.json.bak`                              |
| UCI      | `uci get sing-box`（读）；写入 / commit 由前端标准 `uci` 对象完成 |

### 6.5 并发与超时

- 每个外部命令设超时（默认 10s，重启 15s，失败探测 7s）；超时归类为 `timeout`。
- 临时文件使用唯一后缀，退出时清理，避免残留。
- 后端对同一写操作不做并发合并；前端通过按钮禁用避免重复触发。

## 7. 前端设计（LuCI JS）

### 7.1 合并页面（`overview.js`）

- **状态区（同一面板）**：`form.NamedSection` 中依次放 `form.DummyValue`「版本」、`form.DummyValue`「当前状态」、`form.Flag('enabled')`「启用」，三个字段共用同一 `cbi-section`，无卡片间隙。
- **启用开关**：标准 UCI 表单字段，修改后由页脚按钮提交。
- **动作按钮**：`重启服务` 与 `打开面板` 同在一条 `cbi-page-actions`；`打开面板` 仅当 `status.running && status.panel_port && status.lan_ip` 时显示，点击 `window.open('http://<lan_ip>:<port>')`。后端 `status` 通过解析 `config.json` 的 `services[]`（`type == "api"` 的 `listen_port`）得到端口，通过 `ubus call network.interface.lan status` 得到 LAN IP。
- **页脚按钮**（仅作用于 UCI 表单）：
  - 保存 → `handleSave`（仅暂存 UCI 变更）。
  - 保存并应用 → 自定义 `handleSaveApply`：`handleSave` → `uci.changes()` 检查全会话暂存改动 → 无改动时提示“没有需要应用的改动”；有改动时 `uci.apply(10)`（带 rollback）→ `ui.changes.init()` 同步页头变更徽标 → 后端 `apply` → 原地刷新，并从磁盘重新加载配置（丢弃未保存的配置改动，与离开页面一致）。
  - 重置 → 丢弃 UCI 表单修改。
- **配置区**：文本编辑器 + 独立按钮。
  - 「格式化」→ `format(content)`，成功后回填编辑器。
  - 「保存」→ 比较编辑器与上次加载 / 保存内容；无改动时提示“配置没有变动”，有改动才调 `save(content)`（校验 + 备份 + 写入，不重启）。
  - 「恢复上次备份」→ 二次确认后调 `restore_backup()`（校验 + 备份 + 写回，不重启）。
- **自动刷新**：进入页面取一次 `status`，之后每 5s 轮询版本 / 运行状态，并同步刷新 `打开面板` 按钮的显示与 URL，页面不可见时暂停。
- **离开页面**：不注册 `beforeunload`，未保存改动直接丢弃。
- **视觉约定**：页面纵向为 `h2 sing-box` → 状态 + 启用面板（同一 `cbi-section`）→ 动作按钮（重启 / 打开面板）→ 分隔线 → 配置卡（`h3` + 纯文字按钮工具栏 + `textarea`）。配置编辑器使用 `var(--surface-inset)` / `var(--text-color)` / `var(--border-color)` 跟随主题，不写死背景色；状态区不增加额外信息。

> 不使用 LuCI 默认的 `handleSaveApply`：它会触发 `ui.changes.apply()` 并在应用后整页刷新，导致业务 `apply` 调用丢失。
> 不使用 `uci commit`：该 ubus 方法未包含在 `luci-base` 的 `write.ubus.uci` 授权中（会返回 `-32002`），而 `uci.apply()` 内部走已授权的 `apply` + `confirm`，自带回滚保护。
> `uci.apply()` 只提交、**不碰** LuCI 页头变更徽标，所以提交成功后必须手动 `ui.changes.init()` 重新读取会话暂存集；应用前先用 `uci.changes()` 判断有无改动，避免在“无可应用改动”时把 `NO_DATA`/`NOT_FOUND` 当成错误提示。

### 7.2 结果展示

- **成功**：限时通知（约 3 秒）自动消失。
- **失败**：常驻通知，第一行 `msg`，第二行起为 `output`（`FATAL` 行，等宽 `pre`，可滚动）。
- 不再维护常驻“结果 / 报错输出”框。

> 前端 RPC：`rpc.declare()` 的 `expect` 是“回复模板”，只会取第一个键并做类型回退，因此必须写成 `expect: { '': {} }` 才能拿到完整回复对象。

## 8. 备份与恢复

- 每次配置「保存」或「恢复上次备份」写入前，都会将现有正式配置复制为 `config.json.bak`（覆盖旧的一份，仅保留最近一次）。
- 「保存」与「恢复上次备份」都**不重启**服务；用户需手动点「重启服务」使新配置生效。
- 若 `.bak` 不存在，返回明确提示。

## 9. 运行失败错误展示

- 触发场景：`apply` 启停失败、`restart` 重启失败、或重启后服务未运行。
- 获取方式：后端执行一次 `timeout 5 sing-box run ... -D /usr/share/sing-box` 前台探测，只保留 `FATAL` 行。
- 展示：失败通知第二行起展示这些 `FATAL` 行。
- 第一版**不**读取 `logread`，也不提供常驻“查看日志”按钮。

## 10. 安全与权限（ACL）

- 前端 ACL（`menu.d/*.json`）：view 依赖 `luci-app-sing-box` ACL 组。
- 后端 ACL（`acl.d/*.json`）：放行 ubus 对象 `luci.sing-box`（读：`status`、`read_config`、`format`；写：`apply`、`start`、`stop`、`restart`、`save`、`restore_backup`）以及 `uci` 配置 `sing-box` 的读 / 写；不额外开放裸 `file.exec` 给前端。
- 后端内部访问的命令 / 文件路径全部写死；用户内容只经临时文件传递，杜绝命令注入。
- 配置写入采用“临时文件 + rename”保证原子性，避免半截文件。

## 11. 兼容性与待实测项

1. `sing-box format` 的确切参数（是否支持 `-w`、是否可对指定文件就地格式化）。
2. `sing-box check` 的退出码约定与输出格式（stdout / stderr）。
3. 官方包 UCI `/etc/config/sing-box` 的字段（`enabled` 所在 section / 选项名）。
4. sing-box 二进制实际路径，以及 `-D /usr/share/sing-box` 数据目录是否存在。
5. 运行状态的可靠判定方式（`service list` 对象名 / 实例结构，或 pidfile 路径）。
6. `timeout` 命令是否由 busybox 提供（OpenWrt 默认提供）。
7. OpenWrt 25.12 的 rpcd ucode 插件加载路径与 ubus 注册方式。

任何一项与默认假设不符，均以实测结果更新本文档与实现。

## 12. 测试方案

遵循 AGENTS.md：改动必须配套测试并全部通过，通过后提交 git。

- **后端（ucode）单元测试**
  - 以桩替换命令执行与文件系统，覆盖：
    - `status` 正常 / 命令失败分支；
    - `apply`：`enabled=1` 时 enable+start、`enabled=0` 时 stop+disable、启动失败时探测并返回 `FATAL`；
    - `restart`：成功复核、命令失败 / 未运行 / 超时、失败时探测并返回 `FATAL`；
    - `format` 返回格式化内容、不写正式文件；
    - `save`：校验失败不写文件；成功路径的备份与原子写、不重启；
    - `restore_backup`：`.bak` 缺失、成功写回、覆盖前再备份、不重启；
    - `FATAL` 行过滤（只保留含 `FATAL` 的行）；
    - 错误分类映射（`not_found` / `permission` / `timeout` / `check_failed` / `start_failed`）。
- **前端（JS）**
  - 语法与模块契约检查（模块必须返回 `Class` 子类、`expect: { '': {} }`）。
  - 结构测试：菜单只有一个 view、ACL 与后端方法一致、view 只调用已知方法。
  - 关键纯函数（dirty 判断、状态映射、错误分级）单元测试。
- **打包验证**
  - 使用 OpenWrt SDK 编译 `luci-app-sing-box` 通过。
- **提交**
  - 每完成一个可独立验证的单元即提交一次 git commit，便于追踪与回滚。

## 13. 里程碑

1. **M1 骨架**：包结构、Makefile、menu/ACL、空后端与空 view，能装上并打开页面。
2. **M2 后端只读与状态**：`status`、`read_config`、运行状态判定。
3. **M3 服务控制**：`apply`、`start/stop/restart`，前端启用开关与页脚按钮。
4. **M4 配置编辑**：`format`，配置编辑器与保存 / 恢复按钮。
5. **M5 保存与备份**：`save`、`restore_backup`、失败 `FATAL` 展示。
6. **M6 收尾**：错误文案、超时、防抖、测试补齐、打包验证。

## 14. 未来扩展（非第一版）

- 多版本 / 时间戳备份与恢复列表。
- 常驻日志查看页。
- 配置项可视化编辑。
- 订阅 / 节点管理、流量与连接查看。
- 面板内嵌（iframe）。

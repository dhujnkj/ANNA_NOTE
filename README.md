# Mini Notes with LLM Summary

基于 Anna App 平台的本地笔记应用，通过 Host API 持久化存储，通过 Executa Tool + reverse JSON-RPC sampling 调用 Host LLM 生成总结。

**本地可复现，不需要 Anna 账号、LLM key 或云数据库。**

---

## 1. 项目结构

```
manifest.json                         Anna App 清单（权限、bundle、views、Executa 依赖）
app.json                              保留字段 (app id: 0)
package.json                          Node 项目配置与脚本
vite.config.ts                        Vite 构建配置 (base: "./", outDir: bundle/)
tsconfig.json                         TypeScript 配置
src/
  main.tsx                            React 入口
  App.tsx                             主组件（状态管理与组件编排）
  styles.css                          全局样式
  types/
    anna-runtime.d.ts                 Anna Runtime / storage / tools 的 TS 类型
    note.ts                           Note 和 NotesState 类型
  anna/
    runtime.ts                        AnnaAppRuntime.connect() 一次性连接
    storage.ts                        封装 storage.get / storage.set（读写锁、mutation queue）
    tools.ts                          封装 anna.tools.invoke（工具路由与返回值校验）
    toolIdentity.ts                   统一的 tool_id 与 method 常量
  components/
    NoteForm.tsx                      创建笔记表单
    NoteList.tsx                      笔记列表（空状态/错误状态/删除）
    SummaryPanel.tsx                  Summary 展示（idle/loading/error/success）
bundle/                               npm run build 产物（Anna App UI bundle）
executas/mini-notes-summarizer/
  executa.json                        本地 CLI 发现配置 (tool_id + go type)
  main.go                             go run . 入口（被 executa.json 引用）
  go.mod                              Go module 声明
  cmd/
    mini-notes-summarizer/main.go     binary 构建入口
    package/main.go                   三平台 binary archive 打包器
  internal/
    contract/contract.go              Tool identity 与 describe manifest 契约
    protocol/
      message.go                      JSON-RPC 2.0 信封与错误类型
      server.go                       主 server（reader/dispatcher/worker/reverse RPC）
      pending.go                      线程安全的 pending map（reverse RPC 等待队列）
      writer.go                       stdout frame writer（mutex + flush）
    summarizer/
      prompt.go                       参数校验与 prompt 构建
fixtures/sampling.jsonl               Mock sampling fixture (Anna CLI)
scripts/
  protocol-smoke.mjs                  完整的 reverse-RPC 协议集成测试
  mock-sampling.mjs                   Anna CLI --mock-sampling 包装脚本
  verify-archive.mjs                  Binary archive 结构与安全校验
  verify-all.mjs                      一键验收脚本（所有自动化步骤的总入口）
tests/frontend/
  storage.test.ts                     前端 storage 适配层单元测试
  tools.test.ts                       前端 tools 适配层单元测试
.github/workflows/release.yml         三平台 GitHub Release workflow
```

---

## 2. 环境要求

- **Node.js** 22+ (已测试: v24.16.0)
- **npm** 11+
- **Go** 1.22+ (已测试: 1.26.5)
- **uv** (Anna CLI 的 Python bridge 依赖: https://docs.astral.sh/uv/)
- `anna-app` CLI 已作为项目 devDependency `@anna-ai/cli@0.1.45` 锁定版本，无需全局安装

---

## 3. 安装与构建

```bash
# 安装 Node 依赖
npm ci

# TypeScript 类型检查
npm run typecheck

# 构建前端 bundle → bundle/index.html
npm run build
```

---

## 4. 测试

### 4.1 前端单元测试

```bash
npm test
```

覆盖：storage `exists:false` 映射为空状态、order 单调递增、删除不复用 order、mutation queue 串行化、空白输入不触发 storage、tool_id 与返回值校验。

### 4.2 Go 单元测试

```bash
go -C executas/mini-notes-summarizer test ./...
```

覆盖：initialize v2、describe manifest 契约、sampling 成功/错误/超时、pending 清理、legacy harness (未 initialize 直调 invoke)、stdout 并发写入完整性。

Linux/macOS 可加 race detector：

```bash
go -C executas/mini-notes-summarizer test -race ./...
```

### 4.3 严格清单校验

```bash
npm run validate
# 等价于: npm run build && npx anna-app validate --strict
```

检查 App manifest schema、Host API ACL、Executa grant 与 bundle 引用的一致性。

### 4.4 UI Harness：验证 Storage 与 Tools 通路

```bash
npm run dev:harness
# 等价于: npm run build && npx anna-app dev --no-llm
```

浏览器打开 `http://localhost:5180/`，按以下步骤验证：

| 步骤 | 操作 | 预期 UI 结果 | 实际通道 |
|---|---|---|---|
| 1 | 页面加载 | 显示 "No notes yet. Add one above." | `AnnaAppRuntime.connect()` 成功 |
| 2 | 输入 `明天跟客户 follow up` → Add | 出现 `#1 明天跟客户 follow up`，输入清空 | `storage.get` → `storage.set` |
| 3 | 输入（空） → Add | 按钮 disabled，不触发任何调用 | 无 storage 调用 |
| 4 | 输入 `修复登录 bug` → Add | 出现 `#2 修复登录 bug`，order 递增 | `storage.get` → `storage.set` |
| 5 | 删除 `#1` | 该 note 消失，`#2` 保留（order 不回收） | `storage.get` → `storage.set` |
| 6 | 点击 Summarize | 显示 `[-32603] manifest does not grant 'llm.complete'` | `anna.tools.invoke` → Executa → sampling request → 被 LLM ACL 拦截 |
| 7 | 删除/创建 note 后 | Summary 区域旧错误消失，恢复 placeholder | React state 随 notes 变更清除 |

**Harness RPC log** 是验证 storage 调用的直接证据。在 `anna-app dev` 终端输出或 Dashboard RPC log 面板中，你能看到 `storage.get` 和 `storage.set` 的 JSON-RPC 调用记录。

### 4.5 为什么在 `--no-llm` 下 Summarize 报错是正确的

`--no-llm` 禁用了 LLM bridge。点击 Summarize 后：

1. 前端调用 `anna.tools.invoke(...)` → Harness 路由到 Go Executa ✓
2. Executa 发出 reverse JSON-RPC `sampling/createMessage` ✓
3. Anna runtime 检查 iframe 的 `llm.complete` ACL → 拒绝 (`ui.host_api.llm: []`) → 返回错误

预期错误文案之一：

- `[-32603] harness started with --no-llm`
- `[-32603] manifest does not grant 'llm.complete'`（当前锁定版本的实际输出）

这个错误证明 **UI → tools.invoke → Executa → sampling/createMessage 全链路连通**。后端 sampling 真正的成功路径由以下两个测试独立验证。

### 4.6 后端 Executa Sampling 独立测试

```bash
npm run test:mock-sampling
```

等价于：

```bash
npx anna-app executa dev \
  --dir executas/mini-notes-summarizer \
  --mock-sampling fixtures/sampling.jsonl \
  --invoke summarize \
  --args '{"notes":["Fix the login bug","Prepare the workshop outline"]}' \
  --json
```

预期输出中的 summary 来自 fixture：

```json
{"data":{"summary":"Fix the login issue and prepare a clear workshop outline.", ...}}
```

**不需要 Anna 登录或 LLM key**。CLI 读取 `fixtures/sampling.jsonl` 中预先录制好的 sampling response 直接返回。

### 4.7 完整 Reverse-RPC 协议测试 (自动化证据)

```bash
npm run test:protocol
```

这个测试是 "Tool 没有伪造 summary" 的主要自动化证据。它启动 Go Executa 子进程，完成完整协议：

1. 发送 `initialize`，断言 `protocolVersion: "2.0"` 和 `client_capabilities.sampling`
2. 发送 `describe`，断言 `name`、`host_capabilities: ["llm.sample"]`、`tools[0].parameters[]`
3. 发送 `invoke summarize`，监听 Executa 主动输出的 `sampling/createMessage`
4. 断言 prompt 包含所有原始 notes，metadata 包含 `invoke_id`
5. 回送 fake Host sampling response
6. 断言 `invoke` 返回的 `data.summary` 与 fake sampling text **完全一致**
7. 检查 pending reverse RPC 已清理
8. `shutdown` 并确认进程正常退出

因此该测试同时证明：
- Tool 确实发起 reverse RPC
- stdin reader 能读取 Host 对 reverse RPC 的 response
- invoke worker 没有阻塞 stdin reader
- summary 完全来自 sampling 返回值，不是 Tool 本地规则生成的

如果已构建 binary，可直接指定：

```bash
# Bash / Git Bash
MINI_NOTES_EXECUTABLE=/path/to/mini-notes-summarizer npm run test:protocol
```

```powershell
# PowerShell
$env:MINI_NOTES_EXECUTABLE = "C:\path\to\mini-notes-summarizer.exe"
npm run test:protocol
```

---

## 5. 确认要点

### 5.1 如何确认 notes 存储走的是 `anna.storage.*`

三个独立方式：

1. **UI harness RPC log**：在 `anna-app dev` 终端或 Dashboard RPC log 中，创建/删除 note 时会看到 `storage.get` 和 `storage.set` 的 JSON-RPC 帧
2. **前端源码**：`src/anna/storage.ts` 中只有 `runtime.storage.get({key:"notes"})` 和 `runtime.storage.set({key:"notes",value})`，全局搜索 `localStorage`、`indexedDB` 返回零结果
3. **前端测试**：`tests/frontend/storage.test.ts` 通过 mock Runtime 验证 storage API 调用并断言返回值映射

### 5.2 如何确认 summary 走的是 `anna.tools.invoke → Executa → sampling/createMessage`

四个独立方式：

1. **UI harness RPC log**：点击 Summarize 后会看到 `tools.invoke` 的 RPC 帧和 `[-32603]` 错误返回
2. **Protocol smoke test** (`npm run test:protocol`)：抓取并断言 `sampling/createMessage` 的发出，以及 summary 与 sampling 返回值一致
3. **Mock sampling test** (`npm run test:mock-sampling`)：fixture 的 sampling 回复成为最终 summary
4. **前端源码**：`src/anna/tools.ts` 只有 `runtime.tools.invoke(...)`，没有 `anna.llm.complete`、`fetch` 或本地字符串拼接

---

## 6. 手动 JSON-RPC 测试

Executa 使用 JSON-RPC 2.0 over stdio。stdin 每行一个 JSON frame，stdout 只输出 JSON-RPC 响应。

### 6.1 initialize (v2 协商)

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2.0"}}
```

响应应包含 `protocolVersion: "2.0"` 和 `client_capabilities.sampling`。

### 6.2 describe

```json
{"jsonrpc":"2.0","id":2,"method":"describe"}
```

响应 manifest 应包含：
- `name: "tool-dev-mini-notes-summarizer"`
- `host_capabilities: ["llm.sample"]`
- `tools[0].name: "summarize"`
- `tools[0].parameters[]` (注意是 `parameters[]`，不是 MCP `input_schema`)
- `runtime.type: "binary"`

PowerShell 快速检查 describe：

```powershell
'{"jsonrpc":"2.0","id":2,"method":"describe"}' | go -C executas\mini-notes-summarizer run .
```

### 6.3 invoke (sampling 获取总结)

```json
{"jsonrpc":"2.0","id":3,"method":"invoke","params":{"tool":"summarize","arguments":{"notes":["First note","Second note"]},"invoke_id":"manual-3"}}
```

Tool 会先输出 `sampling/createMessage` 的 reverse request。你必须在 stdin 里以该请求的 `id` 回送：

```json
{"jsonrpc":"2.0","id":1001,"result":{"role":"assistant","content":{"type":"text","text":"Your sampled summary."},"model":"manual","stopReason":"endTurn"}}
```

然后 Executa 才会返回 `id:3` 的 invoke 结果。手动交互容易写错 id，推荐直接使用 `npm run test:protocol`。

---

## 7. 本机 Binary 打包

```bash
npm run package:local
```

打包器逻辑（`executas/mini-notes-summarizer/cmd/package/main.go`）：

1. 检测当前 `GOOS` / `GOARCH`
2. 映射为 Anna platform key
3. 交叉编译 standalone binary（`CGO_ENABLED=0`）
4. 对当前平台 binary 执行 `describe` smoke test
5. 生成 archive root `manifest.json` 并写入 entrypoint 和 permissions
6. 生成 `.tar.gz` (macOS) 或 `.zip` (Windows)

CI 支持 `--goos`、`--goarch`、`--platform` 参数覆盖，复用同一套打包逻辑。

生成的 archive 结构：

```
manifest.json         ← archive root manifest (name, version, entrypoint, permissions)
bin/
  mini-notes-summarizer      ← macOS / Linux
  mini-notes-summarizer.exe  ← Windows
```

archive root 没有额外顶层目录。macOS tar entrypoint 的 mode 是 `0755`。

验证 archive：

```bash
npm run verify:archives
```

检查项包括：文件名平台 key、manifest 解析与版本、entrypoint 文件存在性、无绝对路径/`..` 路径、macOS 可执行位、Windows 后缀。

---

## 8. GitHub Actions Release

Workflow 文件：`.github/workflows/release.yml`

### 触发方式

| 触发条件 | 说明 |
|---|---|
| `git push --tags v*` | 推送 SemVer tag（如 `v1.0.0`）自动触发 |
| Actions 页面 `workflow_dispatch` | 手动填写 target tag |

手动运行时，workflow 将新 tag 绑定到本次 workflow commit；同名 tag 已指向其他 commit 时拒绝覆盖。

### Workflow 阶段

```
test → build-assets (matrix 3 platforms) → release
```

- **test**：`npm ci` → build → typecheck → test → `anna-app validate --strict` → Go test/vet → native binary build → protocol smoke → mock sampling
- **build-assets**：Go 交叉编译三个平台的带版本 binary → archive 打包 → 静态校验 → upload workflow artifact
- **release**：下载全部 artifacts → 验证完整集合 → 创建/定位 GitHub Release → 一次性上传三个 assets

### 预期 Release Assets

```
mini-notes-summarizer-darwin-arm64.tar.gz
mini-notes-summarizer-darwin-x86_64.tar.gz
mini-notes-summarizer-windows-x86_64.zip
```

Workflow artifacts 仅用于 job 间传递，最终交付物是 GitHub Release assets。

---

## 9. 概念关系

| 概念 | 作用 | 在本项目中的位置 |
|---|---|---|
| **App manifest** | 声明 App 权限、UI bundle、views 和对 Executa 的依赖 | 根目录 `manifest.json` |
| **UI bundle** | Vite 构建出的静态 SPA（Anna Runtime 在 iframe 中加载它） | `bundle/index.html` |
| **Executa Tool** | 独立 stdio 进程，响应 Anna Host 的 JSON-RPC 调用 | `executas/mini-notes-summarizer/` |
| **Executa config** | 让本地 CLI 发现 Go 项目、确定 `tool_id` 和启动方式 | `executas/mini-notes-summarizer/executa.json` |
| **Describe manifest** | Tool 运行时暴露的 identity、host capability 和 tool schema | `describe` JSON-RPC 返回值 |
| **Anna Storage (APS KV)** | 前端通过 `anna.storage.get/set` 持久化笔记的 Host API | `src/anna/storage.ts` → `storage.get/set` |
| **Sampling** | Executa 通过 reverse JSON-RPC 向 Host LLM 请求生成文本 | `sampling/createMessage` (server.go) |
| **Binary archive** | 结构化打包产物，含 binary 和 archive manifest | `release/` 目录，`npm run package:local` 生成 |
| **Archive manifest** | 告诉 Anna Agent 解压后的 entrypoint、version 和执行权限 | archive root 的 `manifest.json` |

所有调用位置的 **tool 路由身份** 统一使用：

```
tool-dev-mini-notes-summarizer
```

它同时出现在：App manifest `required_executas`、App manifest `ui.host_api.tools`、Executa `executa.json`、`describe.name`、前端常量 `toolIdentity.ts`，以及 binary archive `manifest.json` 的 `name`。Host 实际路由只依赖 `tool_id`；其余位置保持一致是为了验收和可诊断性。

---

## 10. 完成检查清单

```bash
npm ci                                    # 安装依赖
npm run build                             # 构建前端 bundle
npm run typecheck                         # TypeScript 类型检查 (0 错误)
npm test                                  # 前端单元测试 (2 files, 9 tests)
npm run validate                          # anna-app validate --strict
go -C executas/mini-notes-summarizer test ./...   # Go 单元测试 (12 tests)
go -C executas/mini-notes-summarizer vet ./...     # Go 静态分析
npm run test:protocol                     # 完整 reverse-RPC 协议测试
npm run test:mock-sampling                # CLI 离线 mock sampling
npm run package:local                     # 本机 binary 打包
npm run verify:archives                   # Archive 结构校验
```

全部通过 + UI harness 手动验证（CRUD 走 storage API，Summarize 报预期 LLM 错误），即为完成。

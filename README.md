# LC Harness

LC Harness 是一个**零外部依赖、本地优先、可便携运行**的中文 AI Agent 工作台。它提供类似 Codex 的对话与工具执行体验，并支持 DeepSeek、Ollama 和任意 OpenAI 兼容供应商。

只需要 Node.js 20 或更高版本，不需要 `npm install`。

## 启动

Windows 可以双击 `start.cmd`，或者运行：

如果使用下方提供的便携 ZIP，解压后双击 `启动 LC Harness.bat` 即可，压缩包内已经包含 Node 运行时。

```powershell
node bin/lc-harness.mjs --workspace "C:\path\to\project" --open
```

默认地址：

```text
http://127.0.0.1:4317
```

常用参数：

```text
--port 4317          指定端口
--host 127.0.0.1     指定监听地址
--workspace <path>   指定 Agent 工作区
--data-dir <path>    指定配置和会话目录
--open               启动后打开浏览器
```

## 当前模型

这台测试机已安装：

- Ollama `0.40.16`
- `qwen2.5-coder:7b-q3-harness`，8K 上下文、Q3 量化，约 3.5 GB，默认模型
- `qwen2.5-coder:3b-harness`，8K 上下文版本，约 1.8 GB，快速备用
- `qwen3:4b-harness`，8K 上下文版本，约 2.5 GB，保留备用
- `qwen3:4b`，Ollama 原始标签，保留备用
- `qwen2.5-coder:7b`，约 4.7 GB，保留备用

实测 `qwen2.5-coder:7b-q3-harness` 在预热后完成简单工具任务约 2.6 秒，普通中文回答约 4 秒，并完整占用约 3.9 GB 显存。首次装载模型约需 30 秒，启动后会自动预热并保持 2 小时。`qwen2.5-coder:3b-harness` 可进一步提速，但表达会更简短。`qwen3:4b` 会输出大量隐藏推理并重复调用工具，因此不再作为默认模型。

Ollama 接口：

```text
http://127.0.0.1:11434
```

## 模型供应商

### Ollama

默认配置：

```text
Base URL: http://127.0.0.1:11434/v1
Model:    qwen2.5-coder:7b-q3-harness
```

如需在其他机器复现：

```powershell
ollama pull qwen2.5-coder:3b
ollama serve
```

也可以创建与 LC Harness 相同的 8K 上下文别名：

```powershell
@'
FROM qwen2.5-coder:3b
PARAMETER num_ctx 8192
'@ | Set-Content -Encoding utf8 Modelfile
ollama create qwen2.5-coder:3b-harness -f Modelfile
```

### DeepSeek

在“模型供应商 → DeepSeek”中填写 API Key，或设置环境变量：

```powershell
$env:DEEPSEEK_API_KEY = "sk-..."
node bin/lc-harness.mjs --open
```

默认接口：

```text
https://api.deepseek.com
```

### 自定义接口

任何支持 OpenAI `/chat/completions` 流式响应的服务都可以接入：

```text
Base URL: https://example.com/v1
API Key:  ...
Models:   model-a, model-b
```

客户端会自动补全 `/chat/completions`。如果服务拒绝 `stream_options`，会自动重试一次不含该字段的请求。

## 功能

- 中文界面与中文 Agent 指令
- 流式对话、Markdown、代码复制、推理内容
- 会话搜索、置顶、归档、重命名，以及单项/全部删除
- Markdown / JSON 会话导出
- 文件浏览、读取、搜索、写入和精确编辑
- 工作区命令执行、超时与输出截断
- 多步骤执行计划
- 网页正文读取
- 只读、工作区读写、完全访问权限
- Token 统计、上下文裁剪、停止任务、工具轮数上限
- 桌面与移动端响应式界面

Ollama 默认使用原生 `/api/chat` 快速模式和 Qwen2.5 Coder，模型会保持预热 2 小时。切换到 Qwen3 后如果需要更多推理，可在“设置 → 通用 → Ollama 思考模式”中手动开启。

## 数据与安全

默认数据目录：

```text
.lc-harness/
  config.json
  sessions/
  uploads/
```

服务默认只监听 `127.0.0.1`。API Key 不会通过设置 API 返回给前端。

发布到 GitHub 前运行：

```powershell
npm run check:secrets
```

本地 `.lc-harness/`、环境文件、证书和便携 ZIP 已加入 `.gitignore`。供应商密钥建议通过环境变量提供，例如 `DEEPSEEK_API_KEY`、`AGNES_API_KEY` 或 `CUSTOM_PROVIDER_API_KEY`，不要把真实值写入仓库。

工作区读写模式会阻止文件工具访问工作区之外的路径。Shell 命令从工作区启动，但操作系统 Shell 本身不是完整沙箱；运行不可信代码时应使用容器或虚拟机。

项目根目录中的 `AGENTS.md` 和 `.lc-harness/instructions.md` 会自动加入模型上下文。

## 测试

```powershell
npm test
npm run check:secrets
npm run smoke:ollama
```

自动化测试覆盖配置归一化、密钥保留与脱敏、会话存储、路径越界防护、文件工具、只读权限，以及通过模拟 OpenAI 兼容服务执行的完整流式工具调用循环。`smoke:ollama` 会使用真实本地模型读取工作区并持久化一条测试对话。

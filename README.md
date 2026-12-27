# dsh-our-free-model-check

> 一键测试 **Our Free Model**（`dsh-our-free-model`）插件里的所有模型，告诉你当前时段哪些模型真正可用、哪些不可用以及原因。

## 功能

- 通过 DSH 宿主的 `ctx.llm` 服务读取 `our-free-model` 和 `our-free-model-region` 两个 provider 当前公布的全部模型。
- 对每个模型发送一次极小的 `ping` 流式测试请求，复用 Our Free Model 的真实链路（免费车道、Kilo、EAC、聚合渠道、路由链等都在内）。
- 把结果分成三类：
  - ✅ **当前可用**（按延迟排序）
  - ⚠️ **暂时不可用**（限流/额度用尽、请求超时、网络失败、上游 5xx、空响应）
  - ⛔ **当前不可用**（地区受限、模型不可用、认证/权限、插件停用等）
- 提供两种使用方式：
  - 模型工具 `test_our_free_models`（直接对 AI 说“测试一下免费模型”即可）
  - 斜杠命令 `/our-free-models`（不消耗对话模型额度，直接出结果）

## 安装

### 从 GitHub 安装

从 GitHub 仓库安装：

```powershell
dsh plugin --profile desktop add https://github.com/qazplmzoom/dsh-our-free-model-check
```

若已发布到 npm，也可以：

```powershell
dsh plugin --profile desktop add dsh-our-free-model-check
```

> npm 上新发布的版本可能需满 24 小时才会被 pnpm 默认解析到；要立即试用可指定版本号，例如 `dsh-our-free-model-check@0.1.0`。

### 从本地目录安装

在 DSH 会话里让 AI 调用插件管理器，或使用命令行：

```powershell
dsh plugin --profile desktop add "D:\你的路径\dsh-our-free-model-check"
```

安装后默认启用；如未自动生效，重载一次插件或重启 DSH。要求 DSH 版本 `>=0.2.0-rc.1`。

### 手动加入 profile

在 `%DSH_HOME%/profiles/desktop` 下：

1. `pnpm add "file:D:\你的路径\dsh-our-free-model-check"`
2. 在 `package.json` 的 `dsh.profile.bundles` 中加入 `dsh-our-free-model-check`
3. 在 `cordis.patch.yml` 中加入本包的 `insert`（或直接依赖插件自动加载的 `cordis.patch.yml`）

## 使用

### 方式一：对 AI 说

> 测试一下 our free model 里现在有哪些模型可用

AI 会调用 `test_our_free_models`，返回完整报告。

### 方式二：斜杠命令

在输入框输入：

```
/our-free-models
```

可以附带参数（可选）：

```
/our-free-models timeout=30 concurrency=4
```

- `timeout`：单个模型测试超时秒数，默认 `20`，范围 `5`–`60`
- `concurrency`：并发数，默认 `3`，范围 `1`–`8`

## 设计说明与注意

- **不修改 Our Free Model 的任何设置**：本插件只是通过宿主 `ctx.llm` 读取模型目录并做最小化调用。
- **会消耗极少量额度**：每个模型的测试请求是 `ping` + 最小输出，但 Our Free Model 适配器的输出下限是 512 token，因此每测一个可用模型最多可能消耗 512 个输出 token；被限流/地区拒绝的模型基本不消耗。
- **结果有时效性**：只反映检测那一刻的网络出口、上游额度和拥堵情况。标为“限流/额度用尽”“超时”“上游服务错误”的模型过一段时间可能恢复；标为“地区受限”“模型不可用”的模型在出口网络不变的情况下一般不会恢复。
- **只测当前公布的模型**：如果 Our Free Model 的模型选择器里已经隐藏了某些模型（例如被判定为永远不可用），它们不会出现在检测列表中。
- **并发与限额**：默认并发 3、总时限 240 秒，避免把免费额度打爆；并发过高可能让本来可用的渠道提前返回 429，导致结果偏保守。可通过参数调整。
- 适用于 DSH Web / Desktop 组合（需要 `llm` 和 `tools` 服务；斜杠命令需要 `commands` 服务，缺失时工具仍可用）。

## 开发与测试

```powershell
cd D:\cxcxcxcxcxcxcxcx\dsh-our-free-model-check
node --test test/probe.test.mjs
```

核心逻辑在 `src/probe.js`，入口在 `index.js`。

## License

MIT

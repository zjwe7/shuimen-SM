# webSM

专门用于搭建 **Agent 雏形** 的轻量 TypeScript 框架 + **网页版聊天界面**。
一个 Agent = **LLM + 工具 + 记忆 + 循环**，四块都抽成了接口，方便快速拼出各种 Agent 原型再逐步替换实现。

零运行时依赖（只用 Node 内置 fetch / http / readline），开发依赖仅 TypeScript 与 tsx。

## 快速开始

```bash
npm install        # 只装开发依赖
npm run web        # ★ 启动网页版：浏览器打开 http://localhost:8787
npm run demo       # 离线演示：MockLLM 走一遍完整工具调用循环，无需 API Key
npm run cli        # 终端聊天
npm run typecheck  # 类型检查
npm run build      # 编译到 dist/
```

**网页版**：打开后点右上角 ⚙ 填 API Key（支持中转地址和自定义模型名）即可聊天，
配置面板里可**一键拉取模型列表**（读取服务端 `/models`，点选即填），
LLM 会自动调用工具（current_time / calculator / echo），调用过程显示在气泡间灰字里。
Agent 循环跑在服务端，API Key 不暴露给浏览器。

也可以用环境变量预配置：

```bash
cp .env.example .env   # 填入 OPENAI_API_KEY 等
export $(cat .env | xargs) && npm run web
```

## 目录结构

```
webSM/
├── src/
│   ├── index.ts          # 公共导出
│   ├── types.ts          # 核心类型：Message / ToolDefinition / LLMClient …
│   ├── agent.ts          # Agent 循环：LLM ↔ 工具，带 maxSteps 保护
│   ├── llm/
│   │   └── openai.ts     # OpenAI 兼容客户端（官方 API / 中转 / vLLM / Ollama 均可）
│   ├── tools/
│   │   ├── registry.ts   # 工具注册表：登记、导出规格、安全执行
│   │   └── builtin.ts    # 示例工具：current_time / echo / calculator
│   ├── memory/
│   │   └── memory.ts     # 对话记忆：system prompt + 历史 + 超限裁剪
│   └── cli.ts            # 终端聊天 demo
├── web/
│   ├── server.ts         # 网页版服务（零依赖 Node HTTP + /api/chat）
│   └── public/           # 聊天界面（index.html / app.js / style.css）
├── examples/
│   └── mock-demo.ts      # 离线闭环演示（也当冒烟测试用）
└── dist/                 # npm run build 的产物
```

## 核心概念

| 概念 | 位置 | 说明 |
| --- | --- | --- |
| `LLMClient` | `src/types.ts` | LLM 后端抽象，只一个 `chat()` 方法，换厂商=换实现 |
| `ToolDefinition` | `src/types.ts` | 工具 = JSON Schema 描述 + `handler` |
| `ToolRegistry` | `src/tools/registry.ts` | 登记工具、生成 LLM 规格、异常转文本回填 |
| `Memory` | `src/memory/memory.ts` | 历史管理，超限裁剪且不破坏工具配对 |
| `Agent` | `src/agent.ts` | 驱动 `[LLM ↔ 工具]` 循环直到产出最终文本 |

## 加一个自定义工具

```ts
import { Agent, ToolRegistry, OpenAICompatibleClient } from "./src/index.js";

const tools = new ToolRegistry().register({
  name: "weather",
  description: "查询某个城市的天气",
  parameters: {
    type: "object",
    properties: { city: { type: "string", description: "城市名" } },
    required: ["city"],
  },
  handler: async (args) => {
    // 雏形阶段直接返回假数据，之后换真实接口即可
    return { city: args.city, weather: "晴", temp: 26 };
  },
});

const agent = new Agent({
  llm: new OpenAICompatibleClient({ apiKey: process.env.OPENAI_API_KEY! }),
  tools,
  systemPrompt: "你是一个会查天气的助手。",
});

const result = await agent.run("上海今天天气怎么样？");
console.log(result.text);
```

## 换一个 LLM 后端

实现 `LLMClient` 接口即可，Agent 层完全不用动：

```ts
import type { LLMClient, LLMRequest, LLMResponse } from "./src/types.js";

class MyClient implements LLMClient {
  async chat(request: LLMRequest): Promise<LLMResponse> {
    // 调你自己的模型 / 网关，返回统一的 Message
    return { message: { role: "assistant", content: "…" }, finishReason: "stop" };
  }
}
```

## 设计约定

- **工具异常不打断循环**：`ToolRegistry.execute` 永不抛错，错误文本回填给 LLM 自己判断。
- **maxSteps 兜底**：默认单轮最多 8 步 LLM 调用，防止工具循环失控。
- **记忆裁剪保配对**：超限时从旧到新删，保证开头不会是孤儿的工具结果。
- **可观察**：`onEvent` 能拿到每一步的 LLM 与工具事件，接日志或 UI 都方便。

## 路线图（雏形之后）

- [ ] 流式输出（SSE / onToken 回调）
- [ ] 持久化记忆（SQLite / 文件）
- [ ] 子代理（Agent 互调）
- [ ] MCP 工具接入
- [ ] 重试与限流策略

## License

MIT

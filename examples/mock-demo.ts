/**
 * 离线演示：不连任何真实 LLM，用 MockLLM 走一遍
 * 「工具调用 → 结果回填 → 最终回复」的完整循环。
 * 运行：npm run demo
 */
import { Agent } from "../src/agent.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { calculatorTool, currentTimeTool } from "../src/tools/builtin.js";
import type { LLMClient, LLMRequest, LLMResponse, Message } from "../src/types.js";

/** 按脚本回放的假 LLM */
class MockLLM implements LLMClient {
  private turn = 0;

  async chat(request: LLMRequest): Promise<LLMResponse> {
    this.turn += 1;
    console.log(`[MockLLM 第 ${this.turn} 轮] 看到 ${request.messages.length} 条消息`);

    if (this.turn === 1) {
      // 第一步：要求调用两个工具
      return {
        message: {
          role: "assistant",
          content: null,
          toolCalls: [
            { id: "call_1", name: "current_time", arguments: {} },
            { id: "call_2", name: "calculator", arguments: { expression: "2*(3+4)" } },
          ],
        },
        finishReason: "tool_calls",
      };
    }

    // 第二步：拿到工具结果后给出最终回复
    const toolTexts = request.messages
      .filter((m: Message) => m.role === "tool")
      .map((m) => m.content);
    return {
      message: {
        role: "assistant",
        content: `工具结果已收到：${toolTexts.join(" | ")}。这就是 Agent 雏形的完整闭环。`,
      },
      finishReason: "stop",
    };
  }
}

const tools = new ToolRegistry().registerAll([currentTimeTool, calculatorTool]);
const agent = new Agent({
  name: "webSM-demo",
  llm: new MockLLM(),
  tools,
  systemPrompt: "演示用 Agent",
  onEvent: (event) => {
    if (event.type === "tool_start") {
      console.log(`  → 调用 ${event.call.name} ${JSON.stringify(event.call.arguments)}`);
    }
    if (event.type === "tool_end") {
      console.log(`  ← ${event.call.name} 返回 ${event.result}`);
    }
  },
});

const result = await agent.run("现在几点？顺便算一下 2*(3+4)");

console.log("\n最终回复:", result.text);
console.log(
  "步数:",
  result.steps,
  "| 工具调用:",
  result.toolCalls.map((c) => c.name).join(", "),
  "| 结束原因:",
  result.stopReason,
);

if (result.stopReason !== "completed" || result.toolCalls.length !== 2) {
  console.error("演示失败：循环行为不符合预期");
  process.exitCode = 1;
} else {
  console.log("演示通过 ✅");
}

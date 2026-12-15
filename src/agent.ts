import type {
  AgentEvent,
  AgentRunResult,
  LLMClient,
  LLMUsage,
  ToolCall,
} from "./types.js";
import { Memory } from "./memory/memory.js";
import { ToolRegistry } from "./tools/registry.js";

export interface AgentOptions {
  name?: string;
  llm: LLMClient;
  tools?: ToolRegistry;
  memory?: Memory;
  systemPrompt?: string;
  /** 单轮对话内最多调用 LLM 的次数，防止失控循环 */
  maxSteps?: number;
  model?: string;
  temperature?: number;
  onEvent?: (event: AgentEvent) => void;
}

/**
 * Agent 雏形核心：[LLM ↔ 工具] 循环。
 * run() 一轮 = 一次用户输入 → 若干步 LLM 调用与工具执行 → 最终文本回复。
 */
export class Agent {
  readonly name: string;
  readonly memory: Memory;
  readonly tools: ToolRegistry;
  private readonly llm: LLMClient;
  private readonly maxSteps: number;
  private readonly model: string | undefined;
  private readonly temperature: number | undefined;
  private readonly onEvent: ((event: AgentEvent) => void) | undefined;

  constructor(options: AgentOptions) {
    this.name = options.name ?? "webSM";
    this.llm = options.llm;
    this.tools = options.tools ?? new ToolRegistry();
    this.memory = options.memory ?? new Memory();
    if (options.systemPrompt) this.memory.setSystemPrompt(options.systemPrompt);
    this.maxSteps = options.maxSteps ?? 8;
    this.model = options.model;
    this.temperature = options.temperature;
    this.onEvent = options.onEvent;
  }

  /** 跑一轮对话 */
  async run(input: string, options: { signal?: AbortSignal } = {}): Promise<AgentRunResult> {
    const signal = options.signal;
    this.memory.addUser(input);

    const toolCalls: ToolCall[] = [];
    let usage: LLMUsage | undefined;
    let steps = 0;

    while (steps < this.maxSteps) {
      if (signal?.aborted) {
        return { text: "", steps, toolCalls, usage, stopReason: "aborted" };
      }
      steps += 1;
      this.emit({ type: "step", step: steps });

      const response = await this.llm.chat({
        messages: this.memory.view(),
        tools: this.tools.size > 0 ? this.tools.specs() : undefined,
        model: this.model,
        temperature: this.temperature,
        signal,
      });
      usage = mergeUsage(usage, response.usage);
      this.memory.addAssistant(response.message);
      this.emit({ type: "assistant", message: response.message });

      const calls = response.message.toolCalls ?? [];
      if (calls.length === 0) {
        return {
          text: response.message.content ?? "",
          steps,
          toolCalls,
          usage,
          stopReason: "completed",
        };
      }

      for (const call of calls) {
        toolCalls.push(call);
        this.emit({ type: "tool_start", call });
        const result = await this.tools.execute(call.name, call.arguments, {
          agentName: this.name,
          signal,
        });
        this.memory.addToolResult(call.id, call.name, result);
        this.emit({ type: "tool_end", call, result });
      }
    }

    return { text: "", steps, toolCalls, usage, stopReason: "max_steps" };
  }

  /** 清空历史（保留 system prompt） */
  reset(): void {
    this.memory.clear();
  }

  private emit(event: AgentEvent): void {
    this.onEvent?.(event);
  }
}

function mergeUsage(a: LLMUsage | undefined, b: LLMUsage | undefined): LLMUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

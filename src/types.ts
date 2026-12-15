/**
 * webSM 核心类型
 * 一个 Agent 雏形 = LLM + 工具 + 记忆 + 循环，全部围绕这里的抽象展开。
 */

/** 工具参数的 JSON Schema（根节点为 object） */
export interface JsonSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: string[];
  [key: string]: unknown;
}

export type Role = "system" | "user" | "assistant" | "tool";

/** 一次工具调用 */
export interface ToolCall {
  id: string;
  name: string;
  /** 已解析好的参数对象 */
  arguments: Record<string, unknown>;
}

/** 与具体 LLM 厂商无关的统一消息表示 */
export interface Message {
  role: Role;
  content: string | null;
  /** assistant 角色：要执行的工具调用 */
  toolCalls?: ToolCall[];
  /** tool 角色：结果对应的调用 id */
  toolCallId?: string;
  /** tool 角色：工具名 */
  name?: string;
}

/** 注册给 LLM 看的工具描述 */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
}

/** 工具执行上下文 */
export interface ToolContext {
  /** 所属 Agent 名字 */
  agentName: string;
  /** 可选的取消信号 */
  signal?: AbortSignal;
}

/** 工具定义：描述 + 处理函数 */
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: JsonSchema;
  handler: (args: Record<string, unknown>, ctx: ToolContext) => unknown | Promise<unknown>;
}

export interface LLMRequest {
  messages: Message[];
  tools?: ToolSpec[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface LLMUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export type FinishReason = "stop" | "tool_calls" | "length" | "content_filter" | "unknown";

export interface LLMResponse {
  /** 本轮 assistant 消息（可能带 toolCalls） */
  message: Message;
  finishReason: FinishReason;
  usage?: LLMUsage;
  /** 厂商原始响应，调试用 */
  raw?: unknown;
}

/** LLM 后端抽象：换厂商只换实现 */
export interface LLMClient {
  chat(request: LLMRequest): Promise<LLMResponse>;
}

export type StopReason = "completed" | "max_steps" | "aborted";

export interface AgentRunResult {
  /** 最终回复文本 */
  text: string;
  /** 本轮调用 LLM 的次数 */
  steps: number;
  /** 本轮发生的全部工具调用 */
  toolCalls: ToolCall[];
  usage?: LLMUsage;
  stopReason: StopReason;
}

/** Agent 运行过程事件，可用于日志 / UI */
export type AgentEvent =
  | { type: "step"; step: number }
  | { type: "assistant"; message: Message }
  | { type: "tool_start"; call: ToolCall }
  | { type: "tool_end"; call: ToolCall; result: string };

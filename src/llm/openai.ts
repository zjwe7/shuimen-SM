import type {
  FinishReason,
  LLMClient,
  LLMRequest,
  LLMResponse,
  LLMUsage,
  Message,
  ToolSpec,
} from "../types.js";

export interface OpenAICompatibleOptions {
  apiKey: string;
  /** 兼容 OpenAI Chat Completions 协议的服务地址，默认官方 */
  baseUrl?: string;
  model?: string;
  temperature?: number;
  defaultHeaders?: Record<string, string>;
}

interface ApiToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

/**
 * OpenAI 兼容客户端（零依赖，基于内置 fetch）。
 * 任何实现 Chat Completions 协议的服务都能用：官方 API、中转、vLLM、Ollama 网关……
 */
export class OpenAICompatibleClient implements LLMClient {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly temperature: number;
  private readonly defaultHeaders: Record<string, string>;

  constructor(options: OpenAICompatibleOptions) {
    this.apiKey = options.apiKey;
    this.baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/$/, "");
    this.model = options.model ?? "gpt-4o-mini";
    this.temperature = options.temperature ?? 0.7;
    this.defaultHeaders = options.defaultHeaders ?? {};
  }

  async chat(request: LLMRequest): Promise<LLMResponse> {
    const body: Record<string, unknown> = {
      model: request.model ?? this.model,
      temperature: request.temperature ?? this.temperature,
      messages: request.messages.map(toApiMessage),
    };
    if (request.maxTokens !== undefined) body.max_tokens = request.maxTokens;
    if (request.tools?.length) body.tools = request.tools.map(toApiTool);

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
        ...this.defaultHeaders,
      },
      body: JSON.stringify(body),
      signal: request.signal,
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`LLM 请求失败 ${response.status}: ${detail.slice(0, 300)}`);
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: Record<string, unknown>; finish_reason?: string }>;
      usage?: Record<string, number>;
    };
    const choice = data.choices?.[0];
    if (!choice?.message) throw new Error("LLM 响应缺少 choices[0].message");

    return {
      message: fromApiMessage(choice.message),
      finishReason: mapFinishReason(choice.finish_reason),
      usage: data.usage ? toUsage(data.usage) : undefined,
      raw: data,
    };
  }
}

function toApiMessage(message: Message): Record<string, unknown> {
  if (message.role === "tool") {
    return {
      role: "tool",
      tool_call_id: message.toolCallId,
      name: message.name,
      content: message.content ?? "",
    };
  }
  if (message.role === "assistant" && message.toolCalls?.length) {
    return {
      role: "assistant",
      content: message.content ?? null,
      tool_calls: message.toolCalls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
      })),
    };
  }
  return { role: message.role, content: message.content ?? "" };
}

function toApiTool(spec: ToolSpec): Record<string, unknown> {
  return {
    type: "function",
    function: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
  };
}

function fromApiMessage(raw: Record<string, unknown>): Message {
  const apiCalls = raw.tool_calls as ApiToolCall[] | undefined;
  const toolCalls = apiCalls?.map((call) => ({
    id: call.id,
    name: call.function.name,
    arguments: parseArguments(call.function.arguments),
  }));
  return {
    role: "assistant",
    content: (raw.content as string | null | undefined) ?? null,
    toolCalls,
  };
}

function parseArguments(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text || "{}");
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toUsage(raw: Record<string, number>): LLMUsage {
  return {
    promptTokens: raw.prompt_tokens ?? 0,
    completionTokens: raw.completion_tokens ?? 0,
    totalTokens: raw.total_tokens ?? 0,
  };
}

function mapFinishReason(reason: string | undefined): FinishReason {
  switch (reason) {
    case "stop":
      return "stop";
    case "tool_calls":
    case "function_call":
      return "tool_calls";
    case "length":
      return "length";
    case "content_filter":
      return "content_filter";
    default:
      return "unknown";
  }
}

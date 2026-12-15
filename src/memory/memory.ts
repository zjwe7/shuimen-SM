import type { Message } from "../types.js";

export interface MemoryOptions {
  systemPrompt?: string;
  /** 最多保留的非 system 消息条数（会做工具配对完整性裁剪） */
  maxMessages?: number;
}

/**
 * 对话记忆：system prompt + 历史消息，超限时从旧到新裁剪。
 * 裁剪时保证开头不是「工具结果」或「还没回填结果的工具调用」，避免破坏配对。
 */
export class Memory {
  private messages: Message[] = [];
  private systemPrompt: string | undefined;
  readonly maxMessages: number;

  constructor(options: MemoryOptions = {}) {
    this.systemPrompt = options.systemPrompt;
    this.maxMessages = options.maxMessages ?? 40;
  }

  setSystemPrompt(text: string): void {
    this.systemPrompt = text;
  }

  getSystemPrompt(): string | undefined {
    return this.systemPrompt;
  }

  add(message: Message): void {
    this.messages.push(message);
    this.trim();
  }

  addUser(content: string): void {
    this.add({ role: "user", content });
  }

  addAssistant(message: Message): void {
    this.add({ role: "assistant", content: message.content ?? null, toolCalls: message.toolCalls });
  }

  addToolResult(toolCallId: string, name: string, content: string): void {
    this.add({ role: "tool", content, toolCallId, name });
  }

  /** 给 LLM 看的完整消息列表 */
  view(): Message[] {
    const out: Message[] = [];
    if (this.systemPrompt) out.push({ role: "system", content: this.systemPrompt });
    out.push(...this.messages);
    return out;
  }

  /** 历史条数（不含 system） */
  get length(): number {
    return this.messages.length;
  }

  clear(): void {
    this.messages = [];
  }

  toJSON(): { systemPrompt?: string; messages: Message[] } {
    return { systemPrompt: this.systemPrompt, messages: [...this.messages] };
  }

  static fromJSON(
    data: { systemPrompt?: string; messages: Message[] },
    options: MemoryOptions = {},
  ): Memory {
    const memory = new Memory({
      ...options,
      systemPrompt: data.systemPrompt ?? options.systemPrompt,
    });
    memory.messages = [...data.messages];
    memory.trim();
    return memory;
  }

  private trim(): void {
    while (this.messages.length > this.maxMessages) this.messages.shift();
    while (this.messages.length > 0) {
      const first = this.messages[0];
      const danglingTool = first.role === "tool";
      const pendingCalls = first.role === "assistant" && (first.toolCalls?.length ?? 0) > 0;
      if (danglingTool || pendingCalls) this.messages.shift();
      else break;
    }
  }
}

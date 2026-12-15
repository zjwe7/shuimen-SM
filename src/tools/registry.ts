import type { ToolContext, ToolDefinition, ToolSpec } from "../types.js";

/** 工具结果回填给 LLM 时的长度上限 */
const RESULT_LIMIT = 8000;

/** 工具注册表：登记工具、导出规格、安全执行 */
export class ToolRegistry {
  private tools = new Map<string, ToolDefinition>();

  register(tool: ToolDefinition): this {
    if (this.tools.has(tool.name)) {
      throw new Error(`工具已存在: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
    return this;
  }

  registerAll(tools: ToolDefinition[]): this {
    for (const tool of tools) this.register(tool);
    return this;
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  get size(): number {
    return this.tools.size;
  }

  /** 导出给 LLM 的工具规格 */
  specs(): ToolSpec[] {
    return [...this.tools.values()].map(({ name, description, parameters }) => ({
      name,
      description,
      parameters,
    }));
  }

  /** 执行工具；永不抛错，异常以文本形式返回给 LLM 自行消化 */
  async execute(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<string> {
    const tool = this.tools.get(name);
    if (!tool) return `错误：找不到工具 ${name}`;
    try {
      const result = await tool.handler(args ?? {}, ctx);
      const text = typeof result === "string" ? result : JSON.stringify(result ?? null);
      return text.length > RESULT_LIMIT
        ? `${text.slice(0, RESULT_LIMIT)}…(结果过长已截断)`
        : text;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return `工具执行出错：${message}`;
    }
  }
}

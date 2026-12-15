import type { ToolDefinition } from "../types.js";

/** 获取当前时间 */
export const currentTimeTool: ToolDefinition = {
  name: "current_time",
  description: "获取当前的日期与时间（ISO 8601 与本地时间）",
  parameters: {
    type: "object",
    properties: {},
    required: [],
  },
  handler: () => ({
    iso: new Date().toISOString(),
    local: new Date().toString(),
  }),
};

/** 原样回显文本，调试用 */
export const echoTool: ToolDefinition = {
  name: "echo",
  description: "原样返回传入的文本，调试用",
  parameters: {
    type: "object",
    properties: {
      text: { type: "string", description: "要回显的文本" },
    },
    required: ["text"],
  },
  handler: (args) => String(args.text ?? ""),
};

/** 四则运算 */
export const calculatorTool: ToolDefinition = {
  name: "calculator",
  description: "计算一个四则运算表达式，例如 2*(3+4)",
  parameters: {
    type: "object",
    properties: {
      expression: { type: "string", description: "算术表达式" },
    },
    required: ["expression"],
  },
  handler: (args) => {
    const expression = String(args.expression ?? "");
    if (!/^[0-9+\-*/().%\s]+$/.test(expression)) {
      throw new Error("只支持数字和 + - * / ( ) % .");
    }
    const value = Function(`"use strict"; return (${expression});`)();
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error("计算结果不是有效数字");
    }
    return { expression, value };
  },
};

export const builtinTools: ToolDefinition[] = [currentTimeTool, echoTool, calculatorTool];

#!/usr/bin/env node
/** webSM 交互式 CLI：把 Agent 雏形跑在终端里 */
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { Agent } from "./agent.js";
import { OpenAICompatibleClient } from "./llm/openai.js";
import { builtinTools } from "./tools/builtin.js";
import { ToolRegistry } from "./tools/registry.js";

const HELP = `可用命令：
  /help    显示帮助
  /reset   清空对话历史
  /history 查看历史条数
  /exit    退出`;

async function main(): Promise<void> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    console.log("缺少 OPENAI_API_KEY 环境变量。");
    console.log("可复制 .env.example 为 .env 填好后运行：");
    console.log("  export $(cat .env | xargs) && npm run cli");
    process.exitCode = 1;
    return;
  }

  const tools = new ToolRegistry().registerAll(builtinTools);
  const llm = new OpenAICompatibleClient({
    apiKey,
    baseUrl: process.env.OPENAI_BASE_URL,
    model: process.env.WEBSM_MODEL,
  });

  const agent = new Agent({
    name: "webSM-cli",
    llm,
    tools,
    systemPrompt: "你是 webSM，一个运行在命令行里的 Agent 雏形。回答简洁，需要时调用工具。",
    onEvent: (event) => {
      if (event.type === "tool_start") {
        console.log(` ⚙ 调用工具 ${event.call.name} ${JSON.stringify(event.call.arguments)}`);
      }
    },
  });

  const rl = readline.createInterface({ input: stdin, output: stdout });
  console.log("webSM CLI 已启动，输入 /help 查看命令，/exit 退出。\n");

  while (true) {
    const input = (await rl.question("你 > ")).trim();
    if (!input) continue;
    if (input === "/exit" || input === "/quit") break;
    if (input === "/help") {
      console.log(HELP);
      continue;
    }
    if (input === "/reset") {
      agent.reset();
      console.log("已清空对话历史。");
      continue;
    }
    if (input === "/history") {
      console.log(`历史消息 ${agent.memory.length} 条。`);
      continue;
    }

    try {
      const result = await agent.run(input);
      if (result.stopReason === "max_steps") {
        console.log("（达到最大步数上限，本轮结束）");
      }
      console.log(`webSM > ${result.text}\n`);
    } catch (error) {
      console.log(`出错了：${error instanceof Error ? error.message : String(error)}\n`);
    }
  }

  rl.close();
  console.log("再见 👋");
}

main();

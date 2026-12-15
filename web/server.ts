/**
 * webSM 网页版：零依赖 Node 服务
 * - 静态托管 web/public（聊天界面）
 * - POST /api/chat   跑 Agent 循环（API Key 只存服务端内存，浏览器不接触）
 * - POST /api/config 配置模型（界面右上角 ⚙）
 * - POST /api/reset  清空会话
 *
 * 运行：npm run web   （默认 http://localhost:8787）
 */
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Agent } from "../src/agent.js";
import { Memory } from "../src/memory/memory.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { builtinTools } from "../src/tools/builtin.js";
import { OpenAICompatibleClient } from "../src/llm/openai.js";
import type { AgentEvent } from "../src/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? "0.0.0.0";

const config = {
  apiKey: process.env.OPENAI_API_KEY ?? "",
  baseUrl: process.env.OPENAI_BASE_URL ?? "",
  model: process.env.WEBSM_MODEL ?? "",
};

const tools = new ToolRegistry().registerAll(builtinTools);
const memory = new Memory();
memory.setSystemPrompt("你是 webSM，一个跑在网页里的 Agent 雏形。回答简洁，需要时调用工具。");

let agent: Agent | null = null;

function ensureAgent(): Agent {
  if (!config.apiKey) throw new Error("还没配置 API Key，点右上角 ⚙ 填写");
  if (!agent) {
    agent = new Agent({
      name: "webSM-web",
      llm: new OpenAICompatibleClient({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl || undefined,
        model: config.model || undefined,
      }),
      tools,
      memory,
    });
  }
  return agent;
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function json(res: http.ServerResponse, status: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
}

async function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf-8") || "{}");
  } catch {
    throw new Error("请求体不是合法 JSON");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  try {
    // ── API ──
    if (url.pathname === "/api/status" && req.method === "GET") {
      return json(res, 200, {
        configured: config.apiKey.length > 0,
        model: config.model || "gpt-4o-mini",
        baseUrl: config.baseUrl || "https://api.openai.com/v1",
        history: memory.length,
      });
    }

    if (url.pathname === "/api/config" && req.method === "POST") {
      const body = await readBody(req);
      if (typeof body.apiKey === "string") config.apiKey = body.apiKey.trim();
      if (typeof body.baseUrl === "string") config.baseUrl = body.baseUrl.trim();
      if (typeof body.model === "string") config.model = body.model.trim();
      agent = null; // 重建生效
      return json(res, 200, { ok: true, configured: config.apiKey.length > 0 });
    }

    if (url.pathname === "/api/reset" && req.method === "POST") {
      memory.clear();
      return json(res, 200, { ok: true });
    }

    if (url.pathname === "/api/models" && req.method === "POST") {
      const body = await readBody(req);
      const apiKey =
        typeof body.apiKey === "string" && body.apiKey.trim()
          ? body.apiKey.trim()
          : config.apiKey;
      const baseUrl =
        typeof body.baseUrl === "string" && body.baseUrl.trim()
          ? body.baseUrl.trim()
          : config.baseUrl || "https://api.openai.com/v1";
      if (!apiKey) {
        return json(res, 400, { error: "还没配置 API Key，无法拉取模型列表" });
      }

      const base = baseUrl.replace(/\/+$/, "");
      let response: Response;
      try {
        response = await fetch(`${base}/models`, {
          headers: { authorization: `Bearer ${apiKey}` },
          signal: AbortSignal.timeout(15000),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return json(res, 502, { error: `连接模型服务失败（${base}）：${message}` });
      }
      const text = await response.text();
      if (!response.ok) {
        const detail = text.length > 200 ? text.slice(0, 200) : text;
        return json(res, 502, { error: `拉取模型失败 ${response.status}: ${detail}` });
      }

      let models: string[] = [];
      try {
        const data = JSON.parse(text) as unknown;
        const arr = Array.isArray(data) ? data : (data as { data?: unknown[] }).data;
        models = (arr ?? [])
          .map((m) => (typeof m === "string" ? m : (m as { id?: string })?.id ?? ""))
          .filter((id): id is string => Boolean(id));
      } catch {
        return json(res, 502, { error: "模型列表响应无法解析" });
      }
      return json(res, 200, { models: [...new Set(models)].sort() });
    }

    if (url.pathname === "/api/chat" && req.method === "POST") {
      const body = await readBody(req);
      const message = typeof body.message === "string" ? body.message.trim() : "";
      if (!message) return json(res, 400, { error: "message 不能为空" });

      const events: Array<Record<string, unknown>> = [];
      const onEvent = (event: AgentEvent): void => {
        if (event.type === "tool_start") {
          events.push({ type: "tool_start", name: event.call.name, arguments: event.call.arguments });
        }
        if (event.type === "tool_end") {
          events.push({ type: "tool_end", name: event.call.name, result: event.result });
        }
      };

      const result = await ensureAgent().run(message, { onEvent });
      return json(res, 200, {
        text: result.text,
        steps: result.steps,
        stopReason: result.stopReason,
        toolCalls: result.toolCalls.map((c) => ({ name: c.name, arguments: c.arguments })),
        events,
      });
    }

    // ── 静态文件 ──
    const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
    const file = path.normalize(path.join(PUBLIC_DIR, rel));
    if (!file.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      return res.end("forbidden");
    }
    try {
      const data = await readFile(file);
      res.writeHead(200, {
        "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
      });
      return res.end(data);
    } catch {
      res.writeHead(404);
      return res.end("not found");
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return json(res, 500, { error: message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`webSM 网页版已启动: http://localhost:${PORT}`);
  console.log(`API Key: ${config.apiKey ? "已从环境变量读取" : "未配置（可在网页右上角 ⚙ 里填）"}`);
});

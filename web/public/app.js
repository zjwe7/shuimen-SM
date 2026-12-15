const messages = document.getElementById("messages");
const input = document.getElementById("input");
const sendBtn = document.getElementById("sendBtn");
const statusEl = document.getElementById("status");
const configMask = document.getElementById("configMask");

let busy = false;

function addBubble(kind, text) {
  const row = document.createElement("div");
  row.className = "row " + kind;
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  bubble.textContent = text;
  row.appendChild(bubble);
  messages.appendChild(row);
  messages.scrollTop = messages.scrollHeight;
  return bubble;
}

function addNote(text) {
  const note = document.createElement("div");
  note.className = "note";
  note.textContent = text;
  messages.appendChild(note);
  messages.scrollTop = messages.scrollHeight;
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "请求失败 " + res.status);
  return data;
}

async function send() {
  const text = input.value.trim();
  if (!text || busy) return;
  busy = true;
  input.value = "";
  addBubble("user", text);
  statusEl.textContent = "思考中…";

  try {
    const result = await api("/api/chat", { message: text });
    for (const event of result.events || []) {
      if (event.type === "tool_start") {
        addNote("⚙ " + event.name + " " + JSON.stringify(event.arguments || {}));
      } else if (event.type === "tool_end") {
        const r = String(event.result || "");
        addNote("← " + (r.length > 160 ? r.slice(0, 160) + "…" : r));
      }
    }
    addBubble("ai", result.text || "(空回复)");
    if (result.stopReason === "max_steps") addNote("（达到最大步数上限，本轮结束）");
    statusEl.textContent = "";
  } catch (error) {
    addNote("出错了：" + error.message);
    statusEl.textContent = "";
    if (/API Key/.test(error.message)) openConfig();
  } finally {
    busy = false;
  }
}

function openConfig() {
  configMask.classList.remove("hidden");
}

async function loadStatus() {
  try {
    const status = await api("/api/status");
    if (!status.configured) openConfig();
  } catch (error) {
    addNote("服务异常：" + error.message);
  }
}

sendBtn.addEventListener("click", send);
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    send();
  }
});

document.getElementById("configBtn").addEventListener("click", openConfig);
document.getElementById("cfgCancel").addEventListener("click", () => {
  configMask.classList.add("hidden");
});

document.getElementById("modelFetchBtn").addEventListener("click", async () => {
  const btn = document.getElementById("modelFetchBtn");
  btn.disabled = true;
  btn.textContent = "拉取中…";
  try {
    const data = await api("/api/models", {
      apiKey: document.getElementById("cfgKey").value,
      baseUrl: document.getElementById("cfgUrl").value,
    });
    const select = document.getElementById("modelList");
    select.innerHTML = "";
    for (const id of data.models) {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = id;
      select.appendChild(option);
    }
    if (data.models.length === 0) {
      select.classList.add("hidden");
      alert("该服务没有返回任何模型");
      return;
    }
    select.classList.remove("hidden");
    const current = document.getElementById("cfgModel").value.trim();
    select.value = data.models.includes(current) ? current : data.models[0];
    document.getElementById("cfgModel").value = select.value;
  } catch (error) {
    alert("拉取失败：" + error.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "拉取模型";
  }
});

document.getElementById("modelList").addEventListener("change", (event) => {
  document.getElementById("cfgModel").value = event.target.value;
});

document.getElementById("cfgSave").addEventListener("click", async () => {
  try {
    await api("/api/config", {
      apiKey: document.getElementById("cfgKey").value,
      baseUrl: document.getElementById("cfgUrl").value,
      model: document.getElementById("cfgModel").value,
    });
    configMask.classList.add("hidden");
    addNote("配置已保存。");
  } catch (error) {
    alert("保存失败：" + error.message);
  }
});

document.getElementById("resetBtn").addEventListener("click", async () => {
  if (!confirm("清空当前对话历史？")) return;
  await api("/api/reset", {});
  messages.innerHTML = "";
  addNote("已清空对话历史。");
});

loadStatus();

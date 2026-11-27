const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const state = {
  app: null,
  settings: null,
  sessions: [],
  session: null,
  messages: [],
  attachments: [],
  activeRun: false,
  runController: null,
  inspectorOpen: localStorage.getItem("lc-inspector") !== "closed",
  providerDraftId: "",
  settingsDraft: null,
  settingsTab: "general",
  commandIndex: 0,
  commandResults: [],
  autoScroll: true
};

const ICONS = {
  terminal: "#i-terminal",
  file: "#i-file",
  search: "#i-search",
  shield: "#i-shield",
  spark: "#i-spark",
  chat: "#i-chat"
};

const TOOL_LABELS = {
  list_files: "列出文件",
  read_file: "读取文件",
  write_file: "写入文件",
  edit_file: "编辑文件",
  search_files: "搜索文件",
  run_command: "运行命令",
  update_plan: "更新计划",
  fetch_url: "读取网页"
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function icon(name, className = "") {
  return `<svg class="${className}" aria-hidden="true"><use href="${name}"/></svg>`;
}

async function api(path, options = {}) {
  const init = { ...options, headers: { ...(options.headers || {}) } };
  if (init.body && typeof init.body !== "string") {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(init.body);
  }
  const response = await fetch(path, init);
  const type = response.headers.get("content-type") || "";
  if (!response.ok) {
    let message = `请求失败（HTTP ${response.status}）`;
    if (type.includes("json")) {
      const data = await response.json().catch(() => ({}));
      message = data.error || message;
    } else {
      const body = await response.text().catch(() => "");
      if (body) message = body.slice(0, 500);
    }
    throw new Error(message);
  }
  return type.includes("json") ? response.json() : response.text();
}

function toast(message, kind = "info", duration = 3600) {
  const node = document.createElement("div");
  node.className = `toast ${kind}`;
  node.innerHTML = `${icon(kind === "error" ? "#i-alert" : "#i-check")}<span>${escapeHtml(message)}</span>`;
  $("#toast-stack").append(node);
  setTimeout(() => {
    node.style.opacity = "0";
    node.style.transform = "translateY(4px)";
    setTimeout(() => node.remove(), 180);
  }, duration);
}

function providerById(id) {
  return state.settings?.providers.find((provider) => provider.id === id);
}

function activeProvider() {
  return providerById(state.session?.providerId || state.settings?.activeProviderId) || state.settings?.providers[0];
}

function activeModel() {
  return state.session?.model || state.settings?.activeModel || activeProvider()?.defaultModel || "选择模型";
}

function currentPermission() {
  return state.session?.permission || state.settings?.permission || "workspace-write";
}

function permissionName(permission = currentPermission()) {
  return {
    "read-only": "只读",
    "workspace-write": "工作区读写",
    "full-access": "完全访问"
  }[permission] || "工作区读写";
}

function formatRelative(value) {
  const date = new Date(value);
  const diff = Date.now() - date.getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} 天`;
  return date.toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

function groupSessions(sessions) {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86400000;
  const startWeek = startToday - 6 * 86400000;
  const groups = { 置顶: [], 今天: [], 昨天: [], "最近 7 天": [], 更早: [] };
  for (const session of sessions) {
    if (session.archived) continue;
    if (session.pinned) groups.置顶.push(session);
    else {
      const time = new Date(session.updatedAt).getTime();
      if (time >= startToday) groups.今天.push(session);
      else if (time >= startYesterday) groups.昨天.push(session);
      else if (time >= startWeek) groups["最近 7 天"].push(session);
      else groups.更早.push(session);
    }
  }
  return groups;
}

function renderSessionList() {
  const nav = $("#threads-nav");
  if (!state.sessions.filter((session) => !session.archived).length) {
    nav.innerHTML = `<div class="nav-empty">对话会保存在这里。<br />从一个问题或任务开始吧。</div>`;
    return;
  }
  const groups = groupSessions(state.sessions);
  nav.innerHTML = Object.entries(groups)
    .filter(([, sessions]) => sessions.length)
    .map(
      ([label, sessions]) => `
        <div class="thread-group">
          <div class="thread-group-label">${label}</div>
          ${sessions
            .map(
              (session) => `
                <div class="thread-item ${state.session?.id === session.id ? "active" : ""}" data-session-id="${session.id}" role="button" tabindex="0" title="${escapeHtml(session.title)}">
                  ${icon(session.pinned ? "#i-pin" : "#i-chat", session.pinned ? "thread-pin" : "")}
                  <span class="thread-name">${escapeHtml(session.title)}</span>
                  <button class="thread-delete" data-delete-session="${session.id}" title="删除这个对话" aria-label="删除这个对话">${icon("#i-trash")}</button>
                </div>`
            )
            .join("")}
        </div>`
    )
    .join("");
}

function renderHeader() {
  const title = state.session?.title || "新对话";
  $("#thread-title").textContent = title;
  $("#thread-title").title = title;
  const provider = activeProvider();
  const model = activeModel();
  $("#model-label").textContent = model;
  $("#model-label").title = `${provider?.name || "供应商"} · ${model}`;
  $("#sidebar-model").textContent = `${provider?.name || "No provider"} · ${model}`;
  $("#permission-label").textContent = permissionName();
  $("#workspace-name").textContent = state.app?.workspace || "workspace";
  $("#inspector-workspace").textContent = state.app?.workspace || "—";
  $("#inspector-workspace").title = state.app?.workspace || "";
  $("#settings-workspace-path").textContent = state.app?.workspace || "—";
  $("#settings-data-path").textContent = state.app?.dataDir || "—";
  $("#context-model").textContent = model;
  $("#context-provider").textContent = provider?.name || "—";
  $("#context-permission").textContent = permissionName();
  $$(".permission-popover button").forEach((button) =>
    button.classList.toggle("active", button.dataset.permission === currentPermission())
  );
}

function renderInspector() {
  const plan = state.session?.plan || [];
  const planPanel = $("#plan-panel");
  if (plan.length) {
    const completed = plan.filter((item) => item.status === "completed").length;
    planPanel.innerHTML = `
      <div class="plan-heading"><span>执行计划</span><span>完成 ${completed}/${plan.length}</span></div>
      <div class="plan-list">
        ${plan
          .map(
            (item) => `
              <div class="plan-item ${item.status}">
                <span class="plan-bullet">${item.status === "completed" ? icon("#i-check") : ""}</span>
                <span>${escapeHtml(item.step)}</span>
              </div>`
          )
          .join("")}
      </div>`;
  } else {
    planPanel.innerHTML = `
      <div class="empty-inspector">
        <span class="empty-icon">${icon("#i-spark")}</span>
        <strong>暂无执行计划</strong>
        <p>多步骤任务开始后，智能体会在这里公布执行计划。</p>
      </div>`;
  }

  const toolMessages = (state.messages || []).filter((message) => message.role === "tool");
  const activityPanel = $("#activity-panel");
  if (toolMessages.length) {
    activityPanel.innerHTML = `
      <div class="plan-heading"><span>工具活动</span><span>${toolMessages.length} 次调用</span></div>
      <div class="activity-list">
        ${toolMessages
          .slice(-40)
          .reverse()
          .map(
            (message) => `
              <div class="activity-item ${message.ok === false ? "failed" : ""}">
                <span class="tool-card-icon">${icon(toolIcon(message.name))}</span>
                <span class="activity-copy">
                  <strong>${escapeHtml(TOOL_LABELS[message.name] || message.name || "工具")}</strong>
                  <small>${escapeHtml(String(message.content || "").replace(/\s+/g, " ").slice(0, 110))}</small>
                </span>
                <span class="ok-dot"></span>
              </div>`
          )
          .join("")}
      </div>`;
  } else {
    activityPanel.innerHTML = `
      <div class="empty-inspector">
        <span class="empty-icon">${icon("#i-terminal")}</span>
        <strong>暂无工具活动</strong>
        <p>文件读取、修改、搜索和命令会显示在这里。</p>
      </div>`;
  }

  const usage = state.session?.contextTokens || 0;
  const limit = state.settings?.contextLimit || 8192;
  const percent = Math.min(100, Math.round((usage / limit) * 100));
  $("#context-progress").style.width = `${percent}%`;
  $("#context-used").textContent = formatTokens(usage);
  $("#context-limit").textContent = formatTokens(limit);
  $("#context-meter").textContent = `${percent}%`;
}

function formatTokens(value) {
  const number = Number(value) || 0;
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(1)}m`;
  if (number >= 1000) return `${(number / 1000).toFixed(number >= 10000 ? 0 : 1)}k`;
  return String(number);
}

function renderMessageAttachments(attachments = []) {
  if (!attachments.length) return "";
  return `<div class="message-attachments">${attachments
    .map(
      (attachment) => `
        <span class="message-attachment">${icon("#i-file")}${escapeHtml(attachment.name)}</span>`
    )
    .join("")}</div>`;
}

function toolIcon(name) {
  if (name === "run_command") return ICONS.terminal;
  if (name === "list_files" || name === "read_file" || name === "write_file" || name === "edit_file") return ICONS.file;
  if (name === "search_files" || name === "fetch_url") return ICONS.search;
  if (name === "update_plan") return ICONS.spark;
  return ICONS.shield;
}

function toolArgsPreview(raw) {
  if (!raw) return "";
  try {
    const args = typeof raw === "string" ? JSON.parse(raw) : raw;
    return args.command || args.path || args.query || args.url || args.plan?.map((item) => item.step).join(" · ") || "";
  } catch {
    return String(raw).slice(0, 140);
  }
}

function renderToolCard(call, result = null, live = false) {
  const ok = result?.ok;
  const className = live ? "running" : ok === false || result?.error ? "failed" : "";
  const summary = result?.summary || toolArgsPreview(call.arguments) || (live ? "运行中…" : "");
  const status = live ? "运行中" : ok === false ? "失败" : "完成";
  return `
    <details class="tool-card ${className}" data-tool-id="${escapeHtml(call.id || "")}">
      <summary>
        <span class="tool-card-icon">${icon(toolIcon(call.name))}</span>
        <span class="tool-card-name">${escapeHtml(TOOL_LABELS[call.name] || call.name || "工具")}</span>
        <span class="tool-card-summary">${escapeHtml(summary)}</span>
        <span class="tool-status"><i></i>${status}</span>
      </summary>
      <div class="tool-detail">${escapeHtml(
        result?.output ||
          (() => {
            try {
              return JSON.stringify(JSON.parse(call.arguments || "{}"), null, 2);
            } catch {
              return call.arguments || "";
            }
          })()
      )}</div>
    </details>`;
}

function renderThread() {
  const hasMessages = state.messages.length > 0;
  $("#welcome").hidden = hasMessages;
  $("#thread").hidden = !hasMessages;
  if (!hasMessages) {
    $("#thread").innerHTML = "";
    return;
  }

  const results = new Map(
    state.messages.filter((message) => message.role === "tool").map((message) => [message.toolCallId, message])
  );
  const chunks = [];
  for (const message of state.messages) {
    if (message.role === "user") {
      chunks.push(`
        <article class="turn user-message" data-message-id="${escapeHtml(message.id || "")}">
          <div>
            <div class="user-bubble">${escapeHtml(message.content || "")}</div>
            ${renderMessageAttachments(message.attachments)}
          </div>
        </article>`);
      continue;
    }
    if (message.role !== "assistant") continue;
    const hasReasoning = message.reasoning && state.settings?.showReasoning;
    const hasContent = Boolean(message.content);
    const hasTools = Boolean(message.toolCalls?.length);
    const hasError = Boolean(message.error);
    if (!hasReasoning && !hasContent && !hasTools && !hasError && message.status === "stopped") {
      chunks.push(`
        <article class="turn assistant-message">
          <span class="assistant-avatar">LC</span>
          <div class="assistant-body"><div class="error-card">${icon("#i-stop")}已停止当前任务。</div></div>
        </article>`);
      continue;
    }
    if (!hasReasoning && !hasContent && !hasTools && !hasError) {
      if (state.activeRun) {
        chunks.push(`
          <article class="turn assistant-message working" data-message-id="${escapeHtml(message.id || "")}">
            <span class="assistant-avatar">LC</span>
            <div class="assistant-body">
              <div class="thinking-row"><span class="thinking-dots"><i></i><i></i><i></i></span><span>正在思考</span></div>
            </div>
          </article>`);
      }
      continue;
    }
    chunks.push(`
      <article class="turn assistant-message ${state.activeRun && message.status === "running" ? "working" : ""}" data-message-id="${escapeHtml(message.id || "")}">
        <span class="assistant-avatar">LC</span>
        <div class="assistant-body">
          ${
            hasReasoning
              ? `<details class="reasoning-block"><summary>${icon("#i-brain")}推理过程</summary><div class="reasoning-content">${escapeHtml(message.reasoning)}</div></details>`
              : ""
          }
          ${hasContent ? `<div class="markdown">${renderMarkdown(message.content)}</div>` : ""}
          ${hasTools
            ? message.toolCalls
                .map((call) => {
                  const result = results.get(call.id);
                  return renderToolCard(
                    call,
                    result
                      ? {
                          ok: result.ok,
                          output: result.content,
                          summary: String(result.content || "").replace(/\s+/g, " ").slice(0, 200)
                        }
                      : null,
                    !result && state.activeRun
                  );
                })
                .join("")
            : ""}
          ${hasError ? `<div class="error-card">${icon("#i-alert")}<span>${escapeHtml(message.error)}</span></div>` : ""}
          ${
            hasContent && !state.activeRun
              ? `<div class="assistant-actions"><button data-copy-message="${escapeHtml(message.id || "")}">${icon("#i-copy")}复制</button></div>`
              : ""
          }
        </div>
      </article>`);
  }
  if (state.activeRun && !state.messages.some((message) => message.status === "running")) {
    chunks.push(`
      <article class="turn assistant-message working">
        <span class="assistant-avatar">LC</span>
        <div class="assistant-body"><div class="thinking-row"><span class="thinking-dots"><i></i><i></i><i></i></span><span>正在执行</span></div></div>
      </article>`);
  }
  $("#thread").innerHTML = chunks.join("");
  if (state.autoScroll) requestAnimationFrame(scrollToBottom);
}

function inlineMarkdown(text) {
  const tokens = [];
  const preserve = (html) => {
    const token = `\u0000LCINLINE${tokens.length}\u0000`;
    tokens.push(html);
    return token;
  };
  let value = text
    .replace(/`([^`\n]+)`/g, (_, code) => preserve(`<code>${code}</code>`))
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, url) =>
      preserve(`<a href="${url}" target="_blank" rel="noreferrer">${label}</a>`)
    )
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, prefix, url) =>
      `${prefix}${preserve(`<a href="${url}" target="_blank" rel="noreferrer">${url}</a>`)}`
    )
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?]|$)/g, "$1<em>$2</em>")
    .replace(/~~([^~]+)~~/g, "<del>$1</del>");
  value = value.replace(/\u0000LCINLINE(\d+)\u0000/g, (_, index) => tokens[Number(index)]);
  return value;
}

function renderMarkdown(source) {
  const codeBlocks = [];
  let value = String(source || "").replace(/```([^\n`]*)\n?([\s\S]*?)```/g, (_, language, code) => {
    const token = `\u0000LCCODE${codeBlocks.length}\u0000`;
    codeBlocks.push(`
      <div class="code-block">
        <div class="code-block-head"><span>${escapeHtml(language || "文本")}</span><button class="code-copy" data-copy-code>${icon("#i-copy")}复制</button></div>
        <pre><code>${escapeHtml(code.replace(/\n$/, ""))}</code></pre>
      </div>`);
    return `\n${token}\n`;
  });

  value = escapeHtml(value);
  const lines = value.split(/\r?\n/);
  const out = [];
  let paragraph = [];
  let listType = "";
  let listItems = [];
  let quoteLines = [];
  let table = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    out.push(`<p>${inlineMarkdown(paragraph.join("<br>"))}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!listItems.length) return;
    out.push(`<${listType}>${listItems.map((item) => `<li>${inlineMarkdown(item)}</li>`).join("")}</${listType}>`);
    listItems = [];
    listType = "";
  };
  const flushQuote = () => {
    if (!quoteLines.length) return;
    out.push(`<blockquote>${inlineMarkdown(quoteLines.join("<br>"))}</blockquote>`);
    quoteLines = [];
  };
  const flushTable = () => {
    if (!table.length) return;
    const rows = table
      .filter((line) => !/^\s*\|?[\s:|-]+\|?\s*$/.test(line))
      .map((line) =>
        line
          .replace(/^\s*\|/, "")
          .replace(/\|\s*$/, "")
          .split("|")
          .map((cell) => cell.trim())
      );
    if (rows.length) {
      out.push(
        `<table class="markdown-table"><thead><tr>${rows[0]
          .map((cell) => `<th>${inlineMarkdown(cell)}</th>`)
          .join("")}</tr></thead><tbody>${rows
          .slice(1)
          .map((row) => `<tr>${row.map((cell) => `<td>${inlineMarkdown(cell)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`
      );
    }
    table = [];
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
    flushTable();
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const codeMatch = line.match(/^\u0000LCCODE(\d+)\u0000$/);
    if (codeMatch) {
      flushAll();
      out.push(codeBlocks[Number(codeMatch[1])]);
      continue;
    }
    if (!line.trim()) {
      flushAll();
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line) && lines[index + 1] && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[index + 1])) {
      flushParagraph();
      flushList();
      flushQuote();
      table.push(line);
      while (index + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[index + 1])) {
        table.push(lines[++index]);
      }
      flushTable();
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushAll();
      const level = heading[1].length + 1;
      out.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }
    if (/^\s*(---+|\*\*\*+|___+)\s*$/.test(line)) {
      flushAll();
      out.push("<hr>");
      continue;
    }
    const quote = line.match(/^&gt;\s?(.*)$/);
    if (quote) {
      flushParagraph();
      flushList();
      quoteLines.push(quote[1]);
      continue;
    }
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph();
      flushQuote();
      const nextType = unordered ? "ul" : "ol";
      if (listType && listType !== nextType) flushList();
      listType = nextType;
      listItems.push((unordered || ordered)[1]);
      continue;
    }
    flushList();
    flushQuote();
    flushTable();
    paragraph.push(line);
  }
  flushAll();
  return out.join("").replace(/\u0000LCCODE(\d+)\u0000/g, (_, index) => codeBlocks[Number(index)]);
}

function scrollToBottom(force = false) {
  const scroller = $("#chat-scroll");
  if (!force && !state.autoScroll) return;
  scroller.scrollTop = scroller.scrollHeight;
}

function renderComposer() {
  const input = $("#prompt");
  input.placeholder = state.session
    ? "继续追问，或者描述下一项改动…"
    : "让 LC Harness 开始工作…";
  input.style.height = "auto";
  input.style.height = `${Math.min(190, Math.max(39, input.scrollHeight))}px`;
  $("#attachment-tray").hidden = !state.attachments.length;
  $("#attachment-tray").innerHTML = state.attachments
    .map(
      (attachment, index) => `
        <span class="attachment-pill">
          ${icon("#i-file")}
          <span title="${escapeHtml(attachment.name)}">${escapeHtml(attachment.name)}</span>
          <button data-remove-attachment="${index}" aria-label="Remove attachment">${icon("#i-x")}</button>
        </span>`
    )
    .join("");
  const send = $("#send-button");
  send.classList.toggle("running", state.activeRun);
  send.title = state.activeRun ? "停止" : "发送消息";
  send.setAttribute("aria-label", state.activeRun ? "停止" : "发送消息");
  send.disabled = !state.activeRun && !input.value.trim() && !state.attachments.length;
  $("#engine-status").textContent = state.activeRun ? "智能体运行中" : "引擎就绪";
}

function renderAll() {
  renderSessionList();
  renderHeader();
  renderThread();
  renderInspector();
  renderComposer();
}

async function loadSession(id) {
  closePopovers();
  if (state.activeRun) {
    toast("切换对话前请先停止当前任务。", "error");
    return;
  }
  try {
    const { session } = await api(`/api/sessions/${encodeURIComponent(id)}`);
    state.session = session;
    state.messages = session.messages || [];
    state.attachments = [];
    state.autoScroll = true;
    renderAll();
  } catch (error) {
    toast(error.message, "error");
  }
}

function clearThread() {
  if (state.activeRun) {
    toast("请先停止当前任务。", "error");
    return;
  }
  state.session = null;
  state.messages = [];
  state.attachments = [];
  state.autoScroll = true;
  $("#prompt").value = "";
  $("#slash-menu").hidden = true;
  renderAll();
  $("#prompt").focus();
}

async function refreshSessions() {
  try {
    const { sessions } = await api("/api/sessions");
    state.sessions = sessions;
    renderSessionList();
  } catch (error) {
    toast(error.message, "error");
  }
}

async function createSession() {
  const provider = activeProvider();
  const { session } = await api("/api/sessions", {
    method: "POST",
    body: {
      providerId: provider?.id,
      model: state.settings?.activeModel || provider?.defaultModel,
      permission: state.settings?.permission
    }
  });
  state.session = session;
  state.messages = [];
  await refreshSessions();
  return session;
}

function parseSSEBlock(block) {
  const lines = block.split(/\r?\n/);
  let event = "message";
  const data = [];
  for (const line of lines) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  if (!data.length) return null;
  const raw = data.join("\n");
  try {
    return { event, data: JSON.parse(raw) };
  } catch {
    return { event, data: raw };
  }
}

async function consumeSSE(response, onEvent) {
  if (!response.ok) {
    const body = await response.text();
    let message = `请求失败（HTTP ${response.status}）`;
    try {
      message = JSON.parse(body).error || message;
    } catch {}
    throw new Error(message);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let boundary;
    while ((boundary = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const event = parseSSEBlock(block);
      if (event) onEvent(event);
    }
  }
  buffer += decoder.decode().replace(/\r\n/g, "\n");
  if (buffer.trim()) {
    const event = parseSSEBlock(buffer);
    if (event) onEvent(event);
  }
}

async function sendMessage() {
  if (state.activeRun) {
    await stopRun();
    return;
  }
  const input = $("#prompt");
  $("#slash-menu").hidden = true;
  const content = input.value.trim();
  if (!content && !state.attachments.length) return;

  if (content.startsWith("/") && !content.includes("\n")) {
    const command = content.split(/\s+/)[0].toLowerCase();
    if (["/new", "/clear"].includes(command)) {
      input.value = "";
      clearThread();
      return;
    }
    if (command === "/help") {
      input.value = "";
      toast("Enter to send · Shift+Enter for a new line · Ctrl+K to search · /new starts fresh · @ files can be attached", "info", 6000);
      renderComposer();
      return;
    }
  }

  if (!state.session) {
    try {
      await createSession();
    } catch (error) {
      toast(error.message, "error");
      return;
    }
  }

  const attachments = state.attachments.map((attachment) => ({ ...attachment }));
  const userMessage = {
    id: `local_${Date.now()}`,
    role: "user",
    content,
    attachments,
    createdAt: new Date().toISOString()
  };
  state.messages.push(userMessage);
  input.value = "";
  state.attachments = [];
  state.activeRun = true;
  state.autoScroll = true;
  renderAll();
  scrollToBottom(true);

  const provider = activeProvider();
  const model = activeModel();
  state.runController = new AbortController();

  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(state.session.id)}/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        content,
        attachments,
        providerId: provider?.id,
        model,
        permission: currentPermission()
      }),
      signal: state.runController.signal
    });
    await consumeSSE(response, handleStreamEvent);
  } catch (error) {
    if (error.name !== "AbortError") {
      toast(error.message, "error", 7000);
      state.messages.push({
        id: `error_${Date.now()}`,
        role: "assistant",
        content: "",
        error: error.message,
        status: "error",
        createdAt: new Date().toISOString()
      });
    }
  } finally {
    state.activeRun = false;
    state.runController = null;
    renderAll();
    await refreshSessions();
    if (state.session) {
      const id = state.session.id;
      const { session } = await api(`/api/sessions/${encodeURIComponent(id)}`).catch(() => ({ session: state.session }));
      if (state.session?.id === id) {
        state.session = session;
        state.messages = session.messages || [];
        renderAll();
      }
    }
  }
}

function handleStreamEvent({ event, data }) {
  if (event === "accepted") {
    const localUser = [...state.messages].reverse().find((message) => message.role === "user" && message.id?.startsWith("local_"));
    if (localUser && data.message) localUser.id = data.message.id;
    if (data.title) {
      state.session.title = data.title;
      renderHeader();
    }
    return;
  }
  if (event === "title") {
    state.session.title = data.title;
    renderHeader();
    refreshSessions();
    return;
  }
  if (event === "message_start") {
    state.messages.push({
      id: data.id,
      role: "assistant",
      content: "",
      reasoning: "",
      toolCalls: [],
      status: "running",
      createdAt: new Date().toISOString()
    });
    renderThread();
    return;
  }
  if (event === "delta") {
    const message = state.messages.find((item) => item.id === data.id);
    if (!message) return;
    if (data.kind === "reasoning") message.reasoning = (message.reasoning || "") + data.text;
    else message.content = (message.content || "") + data.text;
    renderThread();
    return;
  }
  if (event === "message_done") {
    const message = state.messages.find((item) => item.id === data.id);
    if (message) {
      message.status = "complete";
      if (data.toolCalls) message.toolCalls = data.toolCalls;
      if (data.content) message.content = data.content;
    }
    renderThread();
    return;
  }
  if (event === "tool_start") {
    const preview = {
      id: `preview_${data.id}`,
      role: "tool",
      toolCallId: data.id,
      name: data.name,
      content: "运行中…",
      ok: true,
      running: true
    };
    state.messages.push(preview);
    renderThread();
    renderInspector();
    return;
  }
  if (event === "tool_end") {
    const message = [...state.messages].reverse().find((item) => item.role === "tool" && item.toolCallId === data.id);
    if (message) {
      message.content = data.summary || "已完成";
      message.ok = data.ok;
      message.running = false;
    }
    if (data.plan) {
      state.session.plan = data.plan;
      renderInspector();
    }
    renderThread();
    renderInspector();
    return;
  }
  if (event === "usage") {
    state.session.usage = data.usage;
    renderInspector();
    return;
  }
  if (event === "done") {
    state.session.usage = data.usage || state.session.usage;
    state.session.plan = data.plan || state.session.plan;
    renderInspector();
    return;
  }
  if (event === "stopped") {
    toast("任务已停止。", "info");
    return;
  }
  if (event === "error") {
    toast(data.message || "智能体执行失败。", "error", 7000);
    state.messages.push({
      id: `error_${Date.now()}`,
      role: "assistant",
      content: "",
      error: data.message || "智能体执行失败。",
      status: "error",
      createdAt: new Date().toISOString()
    });
    renderThread();
  }
}

async function stopRun() {
  if (!state.session || !state.activeRun) return;
  try {
    await api(`/api/sessions/${encodeURIComponent(state.session.id)}/stop`, { method: "POST" });
  } catch (error) {
    toast(error.message, "error");
  }
}

function togglePopover(id) {
  const target = $(`#${id}`);
  const shouldOpen = target.hidden;
  closePopovers();
  if (shouldOpen) target.hidden = false;
}

function closePopovers(except = "") {
  $$(".popover").forEach((popover) => {
    if (popover.id !== except) popover.hidden = true;
  });
}

function renderModelOptions() {
  const currentProviderId = state.session?.providerId || state.settings.activeProviderId;
  const currentModel = activeModel();
  $("#model-options").innerHTML = state.settings.providers
    .map((provider) => {
      const models = [...new Set([provider.defaultModel, ...(provider.models || [])].filter(Boolean))];
      return `
        <div class="model-group">
          <div class="model-group-name">${escapeHtml(provider.name)}</div>
          ${
            models.length
              ? models
                  .map(
                    (model) => `
                      <button class="model-option ${provider.id === currentProviderId && model === currentModel ? "active" : ""}" data-provider-id="${escapeHtml(provider.id)}" data-model="${escapeHtml(model)}">
                        <span class="model-dot"></span>
                        <span>${escapeHtml(model)}</span>
                        ${icon("#i-check", "check")}
                      </button>`
                  )
                  .join("")
              : `<div class="nav-empty" style="padding:8px 10px;text-align:left">尚未配置模型名称。</div>`
          }
        </div>`;
    })
    .join("");
}

async function selectModel(providerId, model) {
  const provider = providerById(providerId);
  if (!provider) return;
  if (state.session) {
    state.session.providerId = providerId;
    state.session.model = model;
    await api(`/api/sessions/${encodeURIComponent(state.session.id)}`, {
      method: "PATCH",
      body: { providerId, model }
    }).catch(() => {});
  }
  state.settings.activeProviderId = providerId;
  state.settings.activeModel = model;
  renderHeader();
  closePopovers();
  api("/api/settings", {
    method: "POST",
    body: { activeProviderId: providerId, activeModel: model }
  }).catch(() => {});
}

async function selectPermission(permission) {
  if (state.session) {
    state.session.permission = permission;
    await api(`/api/sessions/${encodeURIComponent(state.session.id)}`, {
      method: "PATCH",
      body: { permission }
    }).catch(() => {});
  }
  state.settings.permission = permission;
  if (!state.session) {
    api("/api/settings", { method: "POST", body: { permission } }).catch(() => {});
  }
  closePopovers();
  renderHeader();
  renderComposer();
  toast(`工具权限已切换为“${permissionName(permission)}”。`);
}

async function addFiles(files) {
  for (const file of files) {
    if (file.size > 800_000) {
      toast(`${file.name} 太大，单个附件上限为 800 KB。`, "error");
      continue;
    }
    try {
      const content = await file.text();
      if (content.includes("\0")) {
        toast(`${file.name} 不是可读取的文本文件。`, "error");
        continue;
      }
      state.attachments.push({ name: file.name, type: file.type || "text/plain", size: file.size, content });
    } catch {
      toast(`无法读取 ${file.name}。`, "error");
    }
  }
  renderComposer();
}

function setSettingsTab(tab) {
  state.settingsTab = tab;
  $$("[data-settings-tab]").forEach((button) => button.classList.toggle("active", button.dataset.settingsTab === tab));
  $$("[data-settings-pane]").forEach((pane) => pane.classList.toggle("active", pane.dataset.settingsPane === tab));
}

function openSettings(tab = "general") {
  closePopovers();
  state.settingsDraft = structuredClone(state.settings);
  state.providerDraftId = state.settingsDraft.activeProviderId || state.settingsDraft.providers[0]?.id || "";
  $("#setting-permission").value = state.settingsDraft.permission;
  $("#setting-context").value = state.settingsDraft.contextLimit;
  $("#setting-rounds").value = state.settingsDraft.maxToolRounds;
  $("#setting-send-key").value = state.settingsDraft.sendKey;
  $("#setting-reasoning").value = String(state.settingsDraft.showReasoning);
  $("#setting-ollama-thinking").value = String(state.settingsDraft.ollamaThinking);
  $("#setting-instructions").value = state.settingsDraft.customInstructions || "";
  $("#settings-status").textContent = "";
  $("#settings-status").className = "";
  renderProviderSettings();
  setSettingsTab(tab);
  $("#settings-modal").hidden = false;
}

function closeSettings() {
  $("#settings-modal").hidden = true;
  state.settingsDraft = null;
}

function renderProviderSettings() {
  if (!state.settingsDraft) return;
  const providers = state.settingsDraft.providers;
  if (!providers.find((provider) => provider.id === state.providerDraftId)) {
    state.providerDraftId = providers[0]?.id || "";
  }
  $("#provider-list").innerHTML = providers
    .map(
      (provider) => `
        <button class="provider-tab ${provider.id === state.providerDraftId ? "active" : ""}" data-provider-tab="${escapeHtml(provider.id)}">
          <span class="provider-tab-dot" style="${provider.hasApiKey || provider.apiKey ? "" : "background:var(--text-muted)"}"></span>
          <span>${escapeHtml(provider.name || provider.id)}</span>
          ${icon("#i-chevron")}
        </button>`
    )
    .join("");

  const provider = providers.find((item) => item.id === state.providerDraftId);
  if (!provider) {
    $("#provider-editor").innerHTML = `<div class="empty-inspector"><strong>暂无模型供应商</strong><p>添加一个 OpenAI 兼容供应商后即可开始。</p></div>`;
    return;
  }
  const keyPlaceholder = provider.hasApiKey || provider.apiKey ? "•••••••• (stored)" : "sk-…";
  $("#provider-editor").innerHTML = `
    <div class="settings-section-heading">
      <h3>${escapeHtml(provider.name || "供应商")}</h3>
      <p>支持 OpenAI Chat Completions 请求与流式响应格式。</p>
    </div>
    <div class="form-row">
      <label>显示名称</label>
      <input data-provider-field="name" value="${escapeHtml(provider.name || "")}" />
    </div>
    <div class="form-row">
      <label>基础 URL</label>
      <input data-provider-field="baseUrl" value="${escapeHtml(provider.baseUrl || "")}" placeholder="https://api.example.com/v1" spellcheck="false" />
      <small>OpenAI 接口自动补全 <code>/chat/completions</code>；Ollama 原生模式使用同一主机下的 <code>/api/chat</code>。</small>
    </div>
    <div class="form-row">
      <label>接口类型</label>
      <select data-provider-field="apiStyle">
        <option value="openai" ${provider.apiStyle !== "ollama" ? "selected" : ""}>OpenAI 兼容接口</option>
        <option value="ollama" ${provider.apiStyle === "ollama" ? "selected" : ""}>Ollama 原生接口（支持快速模式）</option>
      </select>
    </div>
    <div class="form-row">
      <label>API 密钥</label>
      <input data-provider-field="apiKey" type="password" value="${provider.apiKey === "••••••••" ? "" : escapeHtml(provider.apiKey || "")}" placeholder="${escapeHtml(keyPlaceholder)}" autocomplete="off" spellcheck="false" />
      <small>保存在本地 <code>.lc-harness/config.json</code>，也支持环境变量。</small>
    </div>
    <div class="form-row">
      <label>环境变量名</label>
      <input data-provider-field="envKey" value="${escapeHtml(provider.envKey || "")}" placeholder="MY_PROVIDER_API_KEY" spellcheck="false" />
    </div>
    <div class="form-grid">
      <div class="form-row">
        <label>模型列表</label>
        <input data-provider-field="models" value="${escapeHtml((provider.models || []).join(", "))}" placeholder="model-a, model-b" spellcheck="false" />
      </div>
      <div class="form-row">
        <label>默认模型</label>
        <input data-provider-field="defaultModel" value="${escapeHtml(provider.defaultModel || "")}" placeholder="model-a" spellcheck="false" />
      </div>
    </div>
    <div class="provider-editor-actions">
      <button class="secondary-button" id="test-provider">测试连接</button>
      <span class="provider-test-result" id="provider-test-result"></span>
      <button class="secondary-button provider-danger" id="delete-provider" ${providers.length <= 1 ? "disabled" : ""}>删除供应商</button>
    </div>`;
}

function readProviderEditor() {
  const provider = state.settingsDraft.providers.find((item) => item.id === state.providerDraftId);
  if (!provider) return;
  for (const input of $$("[data-provider-field]", $("#provider-editor"))) {
    const field = input.dataset.providerField;
    if (field === "models") {
      provider.models = input.value
        .split(",")
        .map((model) => model.trim())
        .filter(Boolean);
    } else {
      provider[field] = input.value;
    }
  }
}

async function saveSettings() {
  if (!state.settingsDraft) return;
  readProviderEditor();
  state.settingsDraft.permission = $("#setting-permission").value;
  state.settingsDraft.contextLimit = Number($("#setting-context").value) || 128000;
  state.settingsDraft.maxToolRounds = Number($("#setting-rounds").value) || 24;
  state.settingsDraft.sendKey = $("#setting-send-key").value;
  state.settingsDraft.showReasoning = $("#setting-reasoning").value === "true";
  state.settingsDraft.ollamaThinking = $("#setting-ollama-thinking").value === "true";
  state.settingsDraft.customInstructions = $("#setting-instructions").value;
  const provider = providerByIdFrom(state.settingsDraft);
  if (provider) {
    state.settingsDraft.activeProviderId = provider.id;
    if (!provider.models.includes(state.settingsDraft.activeModel)) {
      state.settingsDraft.activeModel = provider.defaultModel || provider.models[0] || "";
    }
  }
  const status = $("#settings-status");
  status.textContent = "正在保存…";
  status.className = "";
  try {
    const { settings } = await api("/api/settings", { method: "POST", body: state.settingsDraft });
    state.settings = settings;
    if (state.session) {
      state.session.permission = settings.permission;
      if (!providerById(settings, state.session.providerId)) {
        state.session.providerId = settings.activeProviderId;
        state.session.model = settings.activeModel;
      }
    }
    document.documentElement.dataset.theme = settings.theme;
    renderAll();
    status.textContent = "已保存";
    status.className = "ok";
    setTimeout(closeSettings, 450);
  } catch (error) {
    status.textContent = error.message;
    status.className = "fail";
  }
}

function providerByIdFrom(settings) {
  return settings.providers.find((provider) => provider.id === settings.activeProviderId) || settings.providers[0];
}

async function testProviderDraft() {
  readProviderEditor();
  const provider = state.settingsDraft.providers.find((item) => item.id === state.providerDraftId);
  if (!provider) return;
  const result = $("#provider-test-result");
  result.textContent = "正在测试…";
  result.className = "provider-test-result";
  try {
    const data = await api("/api/provider/test", { method: "POST", body: { provider } });
    result.textContent =
      data.message
        ?.replace("Connected", "已连接")
        .replace(/(\d+) models available/, "发现 $1 个模型") || "已连接";
    result.className = "provider-test-result ok";
    if (data.models?.length) {
      const field = $('[data-provider-field="models"]', $("#provider-editor"));
      field.value = data.models.slice(0, 40).join(", ");
    }
  } catch (error) {
    result.textContent = error.message;
    result.className = "provider-test-result fail";
  }
}

async function patchCurrentSession(body) {
  if (!state.session) return null;
  const result = await api(`/api/sessions/${encodeURIComponent(state.session.id)}`, { method: "PATCH", body });
  state.session = result.session;
  await refreshSessions();
  renderAll();
  return result.session;
}

async function handleThreadAction(action) {
  if (!state.session) return;
  closePopovers();
  if (action === "rename") {
    const title = window.prompt("重命名对话", state.session.title);
    if (title?.trim()) await patchCurrentSession({ title: title.trim() });
  }
  if (action === "pin") {
    await patchCurrentSession({ pinned: !state.session.pinned });
    toast(state.session.pinned ? "对话已置顶。" : "已取消置顶。");
  }
  if (action === "archive") {
    await patchCurrentSession({ archived: true });
    clearThread();
    toast("对话已归档。");
  }
  if (action === "delete") {
    if (!window.confirm(`永久删除“${state.session.title}”？此操作无法撤销。`)) return;
    await api(`/api/sessions/${encodeURIComponent(state.session.id)}`, { method: "DELETE" });
    clearThread();
    await refreshSessions();
    toast("对话已删除。");
  }
}

async function deleteSession(id) {
  const target = state.sessions.find((session) => session.id === id);
  if (!target) return;
  if (!window.confirm(`永久删除“${target.title}”？此操作无法撤销。`)) return;
  await api(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (state.session?.id === id) clearThread();
  await refreshSessions();
  toast("对话已删除。");
}

async function clearAllHistory() {
  const count = state.sessions.filter((session) => !session.archived).length;
  if (!count) {
    toast("当前没有可删除的历史对话。");
    return;
  }
  if (!window.confirm(`永久删除全部 ${count} 个历史对话？此操作无法撤销。`)) return;
  await api("/api/sessions", { method: "DELETE" });
  state.sessions = [];
  clearThread();
  renderAll();
  toast("全部历史对话已删除。");
}

function openCommandPalette() {
  $("#command-modal").hidden = false;
  $("#command-search").value = "";
  state.commandIndex = 0;
  renderCommandResults("");
  setTimeout(() => $("#command-search").focus(), 20);
}

function closeCommandPalette() {
  $("#command-modal").hidden = true;
}

function renderCommandResults(query) {
  const needle = query.toLowerCase().trim();
  state.commandResults = state.sessions
    .filter((session) => !session.archived)
    .filter((session) => !needle || `${session.title} ${session.preview}`.toLowerCase().includes(needle))
    .slice(0, 12);
  state.commandIndex = Math.min(state.commandIndex, Math.max(0, state.commandResults.length - 1));
  $("#command-results").innerHTML = state.commandResults.length
    ? state.commandResults
        .map(
          (session, index) => `
            <button class="command-result ${index === state.commandIndex ? "selected" : ""}" data-command-session="${session.id}">
              ${icon(session.pinned ? "#i-pin" : "#i-chat")}
              <span>${escapeHtml(session.title)}</span>
              <small>${formatRelative(session.updatedAt)}</small>
            </button>`
        )
        .join("")
    : `<div class="command-empty">没有匹配的对话。</div>`;
}

function handleCommandNavigation(direction) {
  if (!state.commandResults.length) return;
  state.commandIndex =
    (state.commandIndex + direction + state.commandResults.length) % state.commandResults.length;
  $$(".command-result").forEach((item, index) =>
    item.classList.toggle("selected", index === state.commandIndex)
  );
  $$(".command-result")[state.commandIndex]?.scrollIntoView({ block: "nearest" });
}

function openCommandSelection() {
  const result = state.commandResults[state.commandIndex];
  if (!result) return;
  closeCommandPalette();
  loadSession(result.id);
}

function bindEvents() {
  $("#brand-home").addEventListener("click", (event) => {
    event.preventDefault();
    clearThread();
  });
  $("#new-thread").addEventListener("click", clearThread);
  $("#threads-nav").addEventListener("click", (event) => {
    const deleteButton = event.target.closest("[data-delete-session]");
    if (deleteButton) {
      event.stopPropagation();
      deleteSession(deleteButton.dataset.deleteSession).catch((error) => toast(error.message, "error"));
      return;
    }
    const item = event.target.closest("[data-session-id]");
    if (item) loadSession(item.dataset.sessionId);
  });
  $("#threads-nav").addEventListener("keydown", (event) => {
    const item = event.target.closest("[data-session-id]");
    if (!item || event.target.closest("[data-delete-session]")) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      loadSession(item.dataset.sessionId);
    }
  });
  $("#thread-search").addEventListener("input", (event) => {
    const needle = event.target.value.toLowerCase().trim();
    $$(".thread-item", $("#threads-nav")).forEach((item) => {
      item.hidden = needle && !item.title.toLowerCase().includes(needle);
    });
    $$(".thread-group", $("#threads-nav")).forEach((group) => {
      group.hidden = ![...group.querySelectorAll(".thread-item")].some((item) => !item.hidden);
    });
  });
  $("#clear-all-history").addEventListener("click", () => {
    clearAllHistory().catch((error) => toast(error.message, "error"));
  });

  $("#prompt").addEventListener("input", (event) => {
    renderComposer();
    const value = event.target.value;
    $("#slash-menu").hidden = !(value.startsWith("/") && !value.includes("\n") && !value.includes(" "));
  });
  $("#prompt").addEventListener("keydown", (event) => {
    const sendWithEnter = state.settings?.sendKey !== "ctrl-enter";
    if (event.key === "Enter" && !event.shiftKey && (sendWithEnter ? !event.ctrlKey && !event.metaKey : event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      sendMessage();
    }
  });
  $("#send-button").addEventListener("click", sendMessage);
  $("#slash-menu").addEventListener("click", (event) => {
    const item = event.target.closest("[data-command]");
    if (!item) return;
    $("#slash-menu").hidden = true;
    if (["/new", "/clear"].includes(item.dataset.command)) clearThread();
    else if (item.dataset.command === "/help") {
      $("#prompt").value = "";
      toast("Enter 发送 · Shift+Enter 换行 · Ctrl+K 搜索 · /new 开始新对话 · 附件用于添加上下文", "info", 6000);
    }
  });
  $("#attach-button").addEventListener("click", () => $("#file-input").click());
  $("#file-input").addEventListener("change", (event) => {
    addFiles([...event.target.files]);
    event.target.value = "";
  });
  $("#attachment-tray").addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-attachment]");
    if (!button) return;
    state.attachments.splice(Number(button.dataset.removeAttachment), 1);
    renderComposer();
  });
  $("#composer").addEventListener("dragover", (event) => {
    event.preventDefault();
    $("#composer").style.borderColor = "var(--accent)";
  });
  $("#composer").addEventListener("dragleave", () => {
    $("#composer").style.borderColor = "";
  });
  $("#composer").addEventListener("drop", (event) => {
    event.preventDefault();
    $("#composer").style.borderColor = "";
    addFiles([...event.dataTransfer.files]);
  });

  $$(".suggestion-card").forEach((card) =>
    card.addEventListener("click", () => {
      $("#prompt").value = card.dataset.prompt;
      renderComposer();
      $("#prompt").focus();
    })
  );
  $("#permission-trigger").addEventListener("click", (event) => {
    event.stopPropagation();
    togglePopover("permission-popover");
  });
  $("#permission-popover").addEventListener("click", (event) => {
    const button = event.target.closest("[data-permission]");
    if (button) selectPermission(button.dataset.permission);
  });
  $("#model-trigger").addEventListener("click", (event) => {
    event.stopPropagation();
    renderModelOptions();
    togglePopover("model-popover");
  });
  $("#model-options").addEventListener("click", (event) => {
    const button = event.target.closest(".model-option");
    if (button) selectModel(button.dataset.providerId, button.dataset.model);
  });
  $("#configure-providers").addEventListener("click", () => {
    closePopovers();
    openSettings("providers");
  });

  $("#thread-menu-trigger").addEventListener("click", (event) => {
    event.stopPropagation();
    if (!state.session) {
      toast("当前还没有可操作的对话。");
      return;
    }
    const pinLabel = $('[data-action="pin"] span', $("#thread-actions"));
    const archive = $('[data-action="archive"]', $("#thread-actions"));
    pinLabel.textContent = state.session.pinned ? "取消置顶" : "置顶对话";
    archive.hidden = state.session.archived;
    $("#thread-actions a[data-action='export']").href = `/api/sessions/${encodeURIComponent(state.session.id)}/export`;
    togglePopover("thread-actions");
  });
  $("#thread-actions").addEventListener("click", (event) => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (action && action !== "export") handleThreadAction(action);
  });

  $("#theme-toggle").addEventListener("click", async () => {
    const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    state.settings.theme = theme;
    $("meta[name='theme-color']").setAttribute("content", theme === "dark" ? "#0e100d" : "#f7f8f3");
    api("/api/settings", { method: "POST", body: { theme } }).catch(() => {});
  });
  $("#inspector-toggle").addEventListener("click", () => {
    state.inspectorOpen = !state.inspectorOpen;
    $("#main-layout").classList.toggle("inspector-closed", !state.inspectorOpen);
    $("#inspector-toggle").classList.toggle("active", state.inspectorOpen);
    localStorage.setItem("lc-inspector", state.inspectorOpen ? "open" : "closed");
  });
  $("#close-inspector").addEventListener("click", () => {
    state.inspectorOpen = false;
    $("#main-layout").classList.add("inspector-closed");
    $("#inspector-toggle").classList.remove("active");
    localStorage.setItem("lc-inspector", "closed");
  });
  $$("[data-tab]").forEach((button) =>
    button.addEventListener("click", () => {
      $$("[data-tab]").forEach((item) => item.classList.toggle("active", item === button));
      $$("[data-pane]").forEach((pane) => pane.classList.toggle("active", pane.dataset.pane === button.dataset.tab));
    })
  );

  $("#open-settings").addEventListener("click", () => openSettings("general"));
  $("#close-settings").addEventListener("click", closeSettings);
  $("#settings-cancel").addEventListener("click", closeSettings);
  $("#settings-save").addEventListener("click", saveSettings);
  $$("[data-settings-tab]").forEach((button) =>
    button.addEventListener("click", () => {
      readProviderEditor();
      setSettingsTab(button.dataset.settingsTab);
    })
  );
  $("#add-provider").addEventListener("click", () => {
    readProviderEditor();
    let index = state.settingsDraft.providers.length + 1;
    let id = `custom-${index}`;
    while (state.settingsDraft.providers.some((provider) => provider.id === id)) {
      index += 1;
      id = `custom-${index}`;
    }
    state.settingsDraft.providers.push({
      id,
      name: "自定义供应商",
      baseUrl: "https://api.example.com/v1",
      apiStyle: "openai",
      apiKey: "",
      envKey: "",
      models: [],
      defaultModel: "",
      headers: {}
    });
    state.providerDraftId = id;
    renderProviderSettings();
    setTimeout(() => $('[data-provider-field="name"]', $("#provider-editor"))?.focus(), 20);
  });
  $("#provider-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-provider-tab]");
    if (!button) return;
    readProviderEditor();
    state.providerDraftId = button.dataset.providerTab;
    renderProviderSettings();
  });
  $("#provider-editor").addEventListener("click", (event) => {
    if (event.target.closest("#test-provider")) testProviderDraft();
    if (event.target.closest("#delete-provider")) {
      readProviderEditor();
      if (state.settingsDraft.providers.length <= 1) return;
      const deleting = state.settingsDraft.providers.find((provider) => provider.id === state.providerDraftId);
      if (!window.confirm(`删除供应商“${deleting?.name || deleting?.id || "当前供应商"}”？`)) return;
      const index = state.settingsDraft.providers.findIndex((provider) => provider.id === state.providerDraftId);
      state.settingsDraft.providers.splice(index, 1);
      state.providerDraftId = state.settingsDraft.providers[0]?.id || "";
      if (state.settingsDraft.activeProviderId === state.providerDraftId) {
        state.settingsDraft.activeProviderId = state.providerDraftId;
      }
      renderProviderSettings();
    }
  });

  $("#open-sidebar").addEventListener("click", () => $("#app").classList.add("sidebar-open"));
  $("#collapse-sidebar").addEventListener("click", () => $("#app").classList.remove("sidebar-open"));
  $("#sidebar-scrim").addEventListener("click", () => $("#app").classList.remove("sidebar-open"));

  $("#chat-scroll").addEventListener("scroll", () => {
    const scroller = $("#chat-scroll");
    state.autoScroll = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 90;
  });
  $("#thread").addEventListener("click", async (event) => {
    const copyCode = event.target.closest("[data-copy-code]");
    if (copyCode) {
      const code = copyCode.closest(".code-block")?.querySelector("code")?.textContent || "";
      await navigator.clipboard.writeText(code);
      copyCode.innerHTML = `${icon("#i-check")}Copied`;
      setTimeout(() => (copyCode.innerHTML = `${icon("#i-copy")}复制`), 1200);
      return;
    }
    const copyMessage = event.target.closest("[data-copy-message]");
    if (copyMessage) {
      const message = state.messages.find((item) => item.id === copyMessage.dataset.copyMessage);
      if (message?.content) {
        await navigator.clipboard.writeText(message.content);
        toast("消息已复制。");
      }
    }
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".popover") && !event.target.closest("#model-trigger") && !event.target.closest("#permission-trigger") && !event.target.closest("#thread-menu-trigger")) {
      closePopovers();
    }
  });

  $("#command-modal").addEventListener("click", (event) => {
    if (event.target === $("#command-modal")) closeCommandPalette();
  });
  $("#command-search").addEventListener("input", (event) => {
    state.commandIndex = 0;
    renderCommandResults(event.target.value);
  });
  $("#command-search").addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      handleCommandNavigation(1);
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      handleCommandNavigation(-1);
    }
    if (event.key === "Enter") {
      event.preventDefault();
      openCommandSelection();
    }
  });
  $("#command-results").addEventListener("click", (event) => {
    const result = event.target.closest("[data-command-session]");
    if (result) {
      closeCommandPalette();
      loadSession(result.dataset.commandSession);
    }
  });

  document.addEventListener("keydown", (event) => {
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === "k") {
      event.preventDefault();
      openCommandPalette();
    }
    if (mod && event.key.toLowerCase() === "n") {
      event.preventDefault();
      clearThread();
    }
    if (event.key === "Escape") {
      closePopovers();
      closeCommandPalette();
      if (!$("#settings-modal").hidden) closeSettings();
      $("#app").classList.remove("sidebar-open");
      $("#slash-menu").hidden = true;
    }
  });
}

async function init() {
  const savedTheme = localStorage.getItem("lc-theme");
  if (savedTheme) document.documentElement.dataset.theme = savedTheme;
  if (window.matchMedia("(max-width: 900px)").matches) state.inspectorOpen = false;
  $("#main-layout").classList.toggle("inspector-closed", !state.inspectorOpen);
  $("#inspector-toggle").classList.toggle("active", state.inspectorOpen);
  bindEvents();
  try {
    const bootstrap = await api("/api/bootstrap");
    state.app = bootstrap.app;
    state.settings = bootstrap.settings;
    state.sessions = bootstrap.sessions;
    document.documentElement.dataset.theme = state.settings.theme || savedTheme || "dark";
    localStorage.setItem("lc-theme", state.settings.theme || "dark");
    $("meta[name='theme-color']").setAttribute(
      "content",
      state.settings.theme === "light" ? "#f7f8f3" : "#0e100d"
    );
    renderAll();
    if (state.sessions.length) {
      const mostRecent = state.sessions.find((session) => !session.archived);
      if (mostRecent) await loadSession(mostRecent.id);
    }
  } catch (error) {
    $("#threads-nav").innerHTML = `<div class="nav-empty">无法连接本地引擎。<br />${escapeHtml(error.message)}</div>`;
    toast(error.message, "error", 8000);
  }
}

init();

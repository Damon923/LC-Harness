import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startServer } from "../src/server.mjs";

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}

function sendSSE(response, payload) {
  response.write(`data: ${JSON.stringify(payload)}\n\n`);
}

test("LC Harness API completes a streamed tool-call loop against an OpenAI-compatible model", async (t) => {
  let requestCount = 0;
  const mockModel = http.createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/v1/models") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: "mock-coder" }] }));
      return;
    }
    if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
      response.writeHead(404);
      response.end();
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    const requestBody = JSON.parse(body);
    requestCount += 1;
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache"
    });

    if (requestCount === 1) {
      assert.ok(requestBody.tools.some((tool) => tool.function.name === "read_file"));
      sendSSE(response, {
        choices: [
          {
            delta: {
              content: "我先检查项目文件。",
              tool_calls: [
                {
                  index: 0,
                  id: "call_read",
                  type: "function",
                  function: {
                    name: "read_file",
                    arguments: JSON.stringify({ path: "README.md" })
                  }
                }
              ]
            }
          }
        ]
      });
    } else {
      const toolMessage = requestBody.messages.find((message) => message.role === "tool");
      assert.ok(toolMessage);
      assert.match(toolMessage.content, /LC Harness/);
      sendSSE(response, { choices: [{ delta: { content: "检查完成。" } }] });
    }
    sendSSE(response, {
      choices: [{ delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 }
    });
    response.write("data: [DONE]\n\n");
    response.end();
  });
  t.after(() => new Promise((resolve) => mockModel.close(resolve)));
  const modelPort = await listen(mockModel);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "lc-server-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "README.md"), "# LC Harness\n测试项目。\n", "utf8");
  const app = await startServer({
    host: "127.0.0.1",
    port: 0,
    workspace: root,
    dataDir: path.join(root, ".lc-harness")
  });
  t.after(() => app.close());

  const health = await fetch(`${app.url}/api/health`).then((response) => response.json());
  assert.equal(health.ok, true);

  const settingsResponse = await fetch(`${app.url}/api/settings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      activeProviderId: "mock",
      activeModel: "mock-coder",
      providers: [
        {
          id: "mock",
          name: "Mock",
          baseUrl: `http://127.0.0.1:${modelPort}/v1`,
          apiKey: "local",
          models: ["mock-coder"],
          defaultModel: "mock-coder"
        }
      ]
    })
  });
  assert.equal(settingsResponse.status, 200);

  const sessionResponse = await fetch(`${app.url}/api/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ providerId: "mock", model: "mock-coder" })
  }).then((response) => response.json());
  const sessionId = sessionResponse.session.id;

  const chatResponse = await fetch(`${app.url}/api/sessions/${sessionId}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      content: "阅读 README 并告诉我项目名称。",
      providerId: "mock",
      model: "mock-coder",
      permission: "workspace-write"
    })
  });
  assert.equal(chatResponse.status, 200);
  const eventText = await chatResponse.text();
  assert.match(eventText, /event: tool_start/);
  assert.match(eventText, /event: tool_end/);
  assert.match(eventText, /event: done/);
  assert.match(eventText, /检查完成/);

  const session = await fetch(`${app.url}/api/sessions/${sessionId}`).then((response) => response.json());
  assert.equal(session.session.title, "阅读 README 并告诉我项目名称。");
  assert.ok(session.session.messages.some((message) => message.role === "tool" && /测试项目/.test(message.content)));
  assert.equal(session.session.messages.filter((message) => message.role === "assistant").length, 2);
  assert.equal(session.session.contextTokens, 25);
  assert.equal(session.session.usage.totalTokens, 50);

  const exported = await fetch(`${app.url}/api/sessions/${sessionId}/export`);
  assert.equal(exported.status, 200);
  assert.match(await exported.text(), /检查完成/);

  const extra = await fetch(`${app.url}/api/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "可删除测试" })
  }).then((response) => response.json());
  const removed = await fetch(`${app.url}/api/sessions/${extra.session.id}`, { method: "DELETE" });
  assert.equal(removed.status, 200);
  assert.equal((await fetch(`${app.url}/api/sessions/${extra.session.id}`)).status, 404);

  const cleared = await fetch(`${app.url}/api/sessions`, { method: "DELETE" });
  assert.equal(cleared.status, 200);
  const remaining = await fetch(`${app.url}/api/sessions`).then((response) => response.json());
  assert.deepEqual(remaining.sessions, []);
});

test("native Ollama mode disables thinking and handles streamed tool calls", async (t) => {
  let requestCount = 0;
  const mockOllama = http.createServer(async (request, response) => {
    if (request.method !== "POST" || request.url !== "/api/chat") {
      response.writeHead(404);
      response.end();
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    assert.equal(payload.think, false);
    assert.equal(payload.keep_alive, "2h");
    assert.match(payload.messages.findLast((message) => message.role === "user").content, /\/no_think/);
    requestCount += 1;
    response.writeHead(200, { "content-type": "application/x-ndjson" });
    if (requestCount === 1) {
      response.end(
        JSON.stringify({
          message: {
            role: "assistant",
            content:
              "```json\n" +
              JSON.stringify({
                name: "read_file",
                arguments: { path: "README.md" }
              }) +
              "\n```\n提前猜测的内容应被忽略。"
          },
          done: false
        }) +
          "\n" +
          JSON.stringify({
            message: { role: "assistant", content: "" },
            done: true,
            prompt_eval_count: 5,
            eval_count: 1
          }) +
          "\n"
      );
      return;
    }
    assert.ok(payload.messages.some((message) => message.role === "tool"));
    const assistantToolCall = payload.messages.find(
      (message) => message.role === "assistant" && message.tool_calls?.length
    );
    assert.equal(typeof assistantToolCall.tool_calls[0].function.arguments, "object");
    response.end(
      JSON.stringify({
        message: { role: "assistant", content: "原生 Ollama 完成。" },
        done: false
      }) +
        "\n" +
        JSON.stringify({
          message: { role: "assistant", content: "" },
          done: true,
          prompt_eval_count: 10,
          eval_count: 5
        }) +
        "\n"
    );
  });
  t.after(() => new Promise((resolve) => mockOllama.close(resolve)));
  const ollamaPort = await listen(mockOllama);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "lc-native-ollama-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(path.join(root, "README.md"), "原生 Ollama 测试", "utf8");
  const app = await startServer({
    host: "127.0.0.1",
    port: 0,
    workspace: root,
    dataDir: path.join(root, ".lc-harness")
  });
  t.after(() => app.close());

  await fetch(`${app.url}/api/settings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      activeProviderId: "local",
      activeModel: "mock-ollama",
      ollamaThinking: false,
      providers: [
        {
          id: "local",
          name: "Local Ollama",
          apiStyle: "ollama",
          baseUrl: `http://127.0.0.1:${ollamaPort}/v1`,
          apiKey: "",
          models: ["mock-ollama"],
          defaultModel: "mock-ollama"
        }
      ]
    })
  });
  const { session } = await fetch(`${app.url}/api/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ providerId: "local", model: "mock-ollama" })
  }).then((response) => response.json());
  const response = await fetch(`${app.url}/api/sessions/${session.id}/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      providerId: "local",
      model: "mock-ollama",
      permission: "workspace-write",
      content: "读取 README。"
    })
  });
  const events = await response.text();
  assert.match(events, /event: tool_end/);
  assert.match(events, /原生 Ollama 完成/);
  const loaded = await fetch(`${app.url}/api/sessions/${session.id}`).then((item) => item.json());
  assert.equal(loaded.session.contextTokens, 15);
  assert.equal(loaded.session.usage.totalTokens, 21);
});

test("Chinese interface assets and security headers are served", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "lc-static-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const app = await startServer({
    host: "127.0.0.1",
    port: 0,
    workspace: root,
    dataDir: path.join(root, ".lc-harness")
  });
  t.after(() => app.close());

  const page = await fetch(app.url);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /<html lang="zh-CN"/);
  assert.match(html, /我们开始做什么/);
  assert.doesNotMatch(html, /What are we building/);
  assert.match(page.headers.get("content-security-policy"), /default-src 'self'/);

  const script = await fetch(`${app.url}/app.js`).then((response) => response.text());
  assert.match(script, /TOOL_LABELS/);
  assert.match(script, /推理过程/);
  assert.match(script, /data-delete-session/);
  assert.match(script, /clearAllHistory/);
  assert.doesNotThrow(() => new Function(script), "browser script must parse without a syntax error");
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ConfigStore, normalizeSettings, publicSettings } from "../src/config.mjs";

test("settings are normalized and secrets stay out of public output", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "lc-config-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new ConfigStore(root);
  const initial = await store.init();

  assert.equal(initial.permission, "workspace-write");
  assert.equal(initial.maxToolRounds, 24);
  assert.equal(initial.activeProviderId, "ollama");
  assert.equal(initial.activeModel, "qwen2.5-coder:7b-q3-harness");
  assert.ok(initial.providers.some((provider) => provider.id === "deepseek"));

  const saved = await store.save({
    ...initial,
    permission: "read-only",
    contextLimit: 9999999,
    providers: [
      {
        id: "My Provider!",
        name: "Custom",
        baseUrl: "https://example.com/v1/",
        apiKey: "top-secret",
        models: "a, b, a"
      }
    ]
  });
  assert.equal(saved.contextLimit, 2_000_000);
  assert.equal(saved.providers[0].id, "my-provider");
  assert.equal(saved.providers[0].baseUrl, "https://example.com/v1");
  assert.deepEqual(saved.providers[0].models, ["a", "b"]);

  const publicValue = publicSettings(saved);
  assert.equal(publicValue.providers[0].apiKey, "");
  assert.equal(publicValue.providers[0].hasApiKey, true);
  assert.ok(!JSON.stringify(publicValue).includes("top-secret"));

  const configText = await fs.readFile(path.join(root, "config.json"), "utf8");
  assert.match(configText, /top-secret/);
});

test("settings merge preserves an existing API key when the UI sends a blank value", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "lc-config-merge-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new ConfigStore(root);
  const initial = await store.init();
  const provider = initial.providers[0];
  await store.save({
    ...initial,
    providers: [{ ...provider, apiKey: "keep-me" }]
  });

  const merged = await store.merge({
    activeModel: "deepseek-reasoner",
    providers: [
      {
        ...provider,
        apiKey: "",
        name: "DeepSeek updated",
        models: ["deepseek-chat", "deepseek-reasoner"]
      }
    ]
  });
  assert.equal(merged.providers[0].apiKey, "keep-me");
  assert.equal(merged.providers[0].name, "DeepSeek updated");
  assert.equal(merged.activeModel, "deepseek-reasoner");
});

test("invalid numeric settings are clamped to safe ranges", () => {
  const value = normalizeSettings({
    contextLimit: -1,
    maxToolRounds: 0,
    commandTimeoutMs: 99999999,
    permission: "anything",
    ollamaThinking: true,
    providers: [{ id: "local", baseUrl: "http://127.0.0.1:11434/v1", apiStyle: "ollama" }]
  });
  assert.equal(value.contextLimit, 8000);
  assert.equal(value.maxToolRounds, 1);
  assert.equal(value.commandTimeoutMs, 600000);
  assert.equal(value.permission, "workspace-write");
  assert.equal(value.ollamaThinking, true);
  assert.equal(value.providers[0].apiStyle, "ollama");
  assert.equal(
    normalizeSettings({
      providers: [{ id: "ollama", baseUrl: "http://127.0.0.1:11434/v1" }]
    }).providers[0].apiStyle,
    "ollama"
  );
});

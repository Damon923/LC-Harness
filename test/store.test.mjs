import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SessionStore, makeSession, safeSessionId } from "../src/store.mjs";

test("sessions can be created, saved, listed, patched and removed", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "lc-store-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new SessionStore(root);
  await store.init();

  const session = await store.create({ title: "第一条对话", model: "qwen2.5-coder:7b" });
  assert.equal((await store.get(session.id)).title, "第一条对话");

  session.messages.push({ id: "m1", role: "user", content: "你好" });
  session.pinned = true;
  await store.save(session);
  const list = await store.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].messageCount, 1);
  assert.equal(list[0].pinned, true);
  assert.equal(list[0].model, "qwen2.5-coder:7b");

  await store.remove(session.id);
  assert.equal(await store.get(session.id), null);
  assert.deepEqual(await store.list(), []);
});

test("session ids reject traversal input", () => {
  assert.throws(() => safeSessionId("../config"), /Invalid session id/);
  assert.throws(() => safeSessionId("not-an-id"), /Invalid session id/);
  assert.equal(safeSessionId(makeSession().id).length, 36);
});

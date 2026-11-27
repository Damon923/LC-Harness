import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createToolRegistry, resolveSafePath } from "../src/tools.mjs";

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "lc-tools-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, "src"));
  await fs.writeFile(path.join(root, "src", "hello.txt"), "你好，LC Harness\nsecond line\n", "utf8");
  return root;
}

test("workspace path guard blocks traversal and allows normal files", async (t) => {
  const root = await fixture(t);
  assert.equal(await resolveSafePath(root, "src/hello.txt"), path.join(root, "src", "hello.txt"));
  assert.equal(await resolveSafePath(root, "/"), root);
  await assert.rejects(() => resolveSafePath(root, "../outside.txt"), /工作区之外/);
});

test("file tools can list, read, search, write and edit", async (t) => {
  const root = await fixture(t);
  const session = { plan: [] };
  const tools = createToolRegistry({ workspace: root, session, permission: "workspace-write" });

  assert.match(await tools.execute("list_files", { depth: 2 }), /src\/hello\.txt/);
  assert.match(await tools.execute("read_file", { path: "src/hello.txt", start_line: 1, end_line: 1 }), /你好，LC Harness/);
  assert.match(await tools.execute("search_files", { query: "second" }), /src\/hello\.txt:2/);
  assert.match(await tools.execute("write_file", { path: "src/new.txt", content: "abc" }), /已写入/);
  assert.match(
    await tools.execute("edit_file", { path: "src/new.txt", old_text: "abc", new_text: "中文" }),
    /已更新/
  );
  assert.equal(await fs.readFile(path.join(root, "src", "new.txt"), "utf8"), "中文");

  await tools.execute("update_plan", {
    plan: [
      { step: "检查", status: "completed" },
      { step: "实现", status: "in_progress" }
    ]
  });
  assert.equal(session.plan.length, 2);
  assert.equal(session.plan[1].status, "in_progress");
});

test("read-only mode blocks changes and tool argument errors are clear", async (t) => {
  const root = await fixture(t);
  const tools = createToolRegistry({ workspace: root, session: {}, permission: "read-only" });
  await assert.rejects(
    () => tools.execute("write_file", { path: "blocked.txt", content: "no" }),
    /只读模式/
  );
  await assert.rejects(() => tools.execute("read_file", "{bad json"), /JSON/);
});

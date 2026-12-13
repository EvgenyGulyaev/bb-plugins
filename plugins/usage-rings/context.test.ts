import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("archived thread keeps its own machine; home uses the primary-machine fallback", () => {
  const source = readFileSync(new URL("./app.tsx", import.meta.url), "utf8");
  const hook = source.slice(source.indexOf("function useOverview("), source.indexOf("function windowLabel"));
  const run = new Function(
    "useBbContext", "experimental_useSidebarThreads", "experimental_useRpcQuery", "useEffect",
    "useSyncExternalStore", "subscribeToVisibility", "isDocumentVisible", "contract", "allowAutoRefresh",
    `${hook}\nreturn useOverview(allowAutoRefresh);`,
  );
  const threads = [
    { id: "current", isArchived: false, host: { id: "primary-machine" } },
    { id: "archived", isArchived: true, host: { id: "remote-machine" } },
  ];
  const sidebar = (options?: { experimental_lifecycles: string[] }) => ({
    threads: threads.filter(thread => (options?.experimental_lifecycles ?? ["active"]).includes(thread.isArchived ? "archived" : "active")),
  });
  const resolve = (threadId: string | null, visible = true, allowAutoRefresh = false) => run(
    () => ({ threadId }), sidebar, ({ input }: { input: unknown }) => ({ input }), () => {},
    () => visible, () => {}, () => visible, {}, allowAutoRefresh,
  );
  assert.equal(resolve("current").hostId, "primary-machine");
  assert.equal(resolve("archived").hostId, "remote-machine");
  assert.equal(resolve(null).hostId, null);
  assert.deepEqual(resolve("current").input, { hostId: "primary-machine", autoRefreshStatusLine: false });
  assert.deepEqual(resolve("current", false, true).input, { hostId: "primary-machine", autoRefreshStatusLine: false });
  assert.deepEqual(resolve("current", true, true).input, { hostId: "primary-machine", autoRefreshStatusLine: true });
});

import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { afterEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { AgentToolDefinition, PluginServerContext } from "@getpaseo/plugin/server";
import contribute from "../index.server.ts";
import type { Connection, SiteRequest } from "../shared/contracts.ts";
import { AGENT_KEY, type Settings, settings } from "../shared/settings.ts";
import { type FakeState, fakeBrowse } from "./fake-browse.ts";

let cleanup: (() => Promise<void>) | undefined;
afterEach(() => cleanup?.());

type Metadata = Record<string, unknown>;
type Hook = (payload: object, context: object) => Promise<{ metadata?: Metadata; tools?: AgentToolDefinition[]; appendSystemPrompt?: string[] } | void>;

/** The whole server half with a stand-in browser, in a stand-in for Paseo that keeps to the parts it uses. */
function start(values: Partial<Settings> | "damaged" = {}, state: Partial<FakeState> = {}) {
  const fake = fakeBrowse(state);
  const hooks = new Map<string, Hook[]>();
  const handlers = new Map<string, (input: object, context: object) => unknown>();
  const agents = new Map<string, ReturnType<typeof createAgent>>();

  const paseo = {
    agents: { ref: (id: string) => agents.get(id) },
    workspaces: {
      ref: (id: string) => ({
        async refresh() {
          if (id === "broken") throw new Error("No such workspace");
          return { projectId: `project of ${id}` };
        },
      }),
    },
  };

  async function run(name: string, payload: object) {
    let result: Awaited<ReturnType<Hook>> = undefined;
    for (const hook of hooks.get(name) ?? []) result = (await hook(payload, { paseo })) ?? result;
    return result;
  }

  const open = (request: object) =>
    run("agent.open.before", {
      request: {
        purpose: "interactive",
        background: false,
        metadata: {},
        capabilities: { tools: true, appendSystemPrompt: true },
        tools: [],
        ...request,
      },
    });

  /** An open agent, with the tools it got when it was last opened. */
  function createAgent(id: string, metadata: Metadata) {
    const agent = {
      id,
      metadata,
      status: "idle",
      archivedAt: null,
      work: [] as string[],
      tools: [] as AgentToolDefinition[],
      /** What Paseo and the agent's provider make of a plugin's offers. */
      capabilities: { tools: true, appendSystemPrompt: true },
      reloads: 0,
      messages: [] as string[],
      get activeTurn() {
        return agent.status === "running" ? { turnId: "1" } : null;
      },
      refresh: async () => {},
      async waitForFinish() {
        while (agent.status === "running") await sleep(5, undefined, { ref: false });
        return { status: "idle" };
      },
      send: async (text: string) => void agent.messages.push(text),
      backgroundWork: { list: async () => agent.work },
      async reload() {
        agent.reloads++;
        await agent.open();
      },
      async open() {
        const { capabilities } = agent;
        agent.tools = (await open({ agentId: id, metadata: agent.metadata, capabilities }))?.tools ?? [];
      },
      async use(name: string, input: object) {
        const tool = agent.tools.find((item) => item.name === `user_chrome_${name}`);
        assert.ok(tool, name);
        agent.status = "running";
        const signal = new AbortController().signal;
        const notifications = { send: async () => {} };
        return tool.execute(tool.input.parse(input), { agent, paseo, notifications, signal } as never);
      },
    };
    return agent;
  }

  const stop = contribute({
    registerSettings: () => ({
      read: async () =>
        values === "damaged"
          ? { status: "invalid", revision: "1", error: "Damaged" }
          : { status: "ready", revision: "1", values: settings.schema.parse(values) },
    }),
    addHook: (name: string, hook: Hook) => void hooks.set(name, [...(hooks.get(name) ?? []), hook]),
    handle: (contract: { name: string }, handler: never) => void handlers.set(contract.name, handler),
  } as unknown as PluginServerContext);

  cleanup = async () => {
    await stop();
    fake.stop();
    cleanup = undefined;
  };

  return {
    ...fake,
    open,
    create: (request: object) => run("agent.create.before", { request: { workspaceId: "home", metadata: {}, ...request } }),
    endTurn(agent: { id: string; metadata: Metadata; status: string }) {
      agent.status = "idle";
      return run("agent.turn.after", { agent });
    },
    close(agent: { id: string; status: string }) {
      agent.status = "closed";
      return run("agent.close.after", { agent });
    },
    archive: (agent: { id: string }) => run("agent.archive.after", { agent }),
    /** Follows the questions in an agent's chat. */
    questions(agentId: string) {
      let now: SiteRequest[] = [];
      handlers.get("site.requests")?.({ agentId }, { push: (requests: SiteRequest[]) => (now = requests) });
      return () => now;
    },
    answer: (id: string, allow: boolean) => handlers.get("site.answer")?.({ id, allow }, {}),
    apply: () => handlers.get("agents.apply")?.({}, { paseo }) as Promise<{ later: boolean }>,
    check: () => handlers.get("connection.check")?.({}, {}) as Promise<Connection>,
    async agent(id: string, on: boolean) {
      const agent = createAgent(id, { [AGENT_KEY]: on });
      agents.set(id, agent);
      await agent.open();
      return agent;
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test("presets the switch of new agents as the settings say", async () => {
  const chosen = start();
  assert.equal(await chosen.create({}), undefined);
  await cleanup?.();

  const all = start({ agents: "all" });
  assert.deepEqual((await all.create({ metadata: { other: 1 } }))?.metadata, { other: 1, [AGENT_KEY]: true });
  assert.equal(await all.create({ metadata: { [AGENT_KEY]: false } }), undefined);
  await cleanup?.();

  const projects = start({ agents: "projects", projects: ["project of home"] });
  assert.equal((await projects.create({}))?.metadata?.[AGENT_KEY], true);
  for (const workspaceId of ["other", "broken", null]) assert.equal(await projects.create({ workspaceId }), undefined);
});

test("gives the tools to agents that have the switch on", async () => {
  const { open } = start();
  const on = { agentId: "reader", metadata: { [AGENT_KEY]: true } };
  const opened = await open(on);
  assert.ok(opened?.tools?.some(({ name }) => name === "user_chrome_open"));
  assert.match(opened?.appendSystemPrompt?.join() ?? "", /user_chrome_/);
  assert.equal((await open({ ...on, capabilities: { tools: true } }))?.appendSystemPrompt, undefined);
  for (const change of [{ metadata: {} }, { purpose: "history" }, { background: true }, { capabilities: { tools: false } }])
    assert.equal(await open({ ...on, ...change }), undefined);
  const without = await open({ ...on, capabilities: { tools: false, appendSystemPrompt: true } });
  assert.deepEqual(without?.tools, []);
  assert.match(without?.appendSystemPrompt?.join() ?? "", /"Enable tools" is off/);
});

test("gives a running agent the tools when it is switched on", async () => {
  const { agent, apply, endTurn } = start();
  const [idle, busy, other] = [await agent("idle", false), await agent("busy", false), await agent("other", false)];
  idle.metadata[AGENT_KEY] = true;
  assert.deepEqual(await apply(), { later: false });
  assert.deepEqual([idle.reloads, idle.tools.length > 0], [1, true]);

  busy.metadata[AGENT_KEY] = true;
  busy.status = "running";
  assert.deepEqual(await apply(), { later: true });
  assert.deepEqual(await apply(), { later: false }, "says it once");
  busy.work = ["a build"];
  await endTurn(busy);
  await settle();
  assert.equal(busy.reloads, 0, "reopening would end its background work");
  busy.work = [];
  await endTurn(busy);
  await settle();
  assert.deepEqual([busy.reloads, busy.tools.length > 0], [1, true]);

  await endTurn(idle);
  await settle();
  assert.deepEqual([idle.reloads, other.reloads], [1, 0]);
});

test("gives an agent that got no tools another chance when it is switched off and on", async () => {
  const { agent, apply } = start();
  const reader = await agent("reader", false);
  reader.metadata[AGENT_KEY] = true;
  reader.capabilities.tools = false;
  await apply();
  await apply();
  assert.deepEqual([reader.reloads, reader.tools], [1, []], "reopening it every time would not help");
  reader.capabilities.tools = true;
  reader.metadata[AGENT_KEY] = false;
  await apply();
  reader.metadata[AGENT_KEY] = true;
  await apply();
  assert.deepEqual([reader.reloads, reader.tools.length > 0], [2, true]);
});

test("keeps the question of an agent that Paseo has closed for a while", async () => {
  const { agent, answer, archive, close, questions } = start();
  const reader = await agent("reader", true);
  const now = questions("reader");
  const opening = reader.use("open", { url: "https://example.com/" });
  while (!now().length) await settle();
  await close(reader);
  assert.equal((await opening).isError, true);
  answer(now()[0]!.id, true);
  while (!reader.messages.length) await settle();
  assert.match(reader.messages[0]!, /allowed example\.com/);

  const again = reader.use("open", { url: "https://example.org/" });
  while (!now().length) await settle();
  await close(reader);
  await archive(reader);
  assert.deepEqual(now(), []);
  await again;
});

test("closes an agent's tabs when it is switched off or closed, and when the plugin stops", async () => {
  const { agent, apply, close, state } = start({ sites: "any" });
  const [first, second, third] = [await agent("first", true), await agent("second", true), await agent("third", true)];
  await first.use("open", { url: "https://example.com/" });
  await second.use("open", { url: "https://example.org/" });
  await third.use("open", { url: "https://example.net/" });
  const open = () => state().tabs.map(({ url }) => url);
  first.metadata[AGENT_KEY] = false;
  await apply();
  assert.deepEqual(open(), ["https://example.org/", "https://example.net/"]);
  assert.equal((await first.use("open", { url: "https://example.com/" })).isError, true);
  await close(second);
  assert.deepEqual(open(), ["https://example.net/"]);
  await cleanup?.();
  assert.deepEqual(open(), []);
});

test("closes tabs also when a program keeps the pictures from being deleted", async (t) => {
  const { agent, close, state } = start({ sites: "any" });
  const [first, second] = [await agent("first", true), await agent("second", true)];
  await first.use("open", { url: "https://example.com/" });
  await second.use("open", { url: "https://example.org/" });
  t.mock.method(fs.promises, "rm", async () => {
    throw new Error("in use");
  });
  t.mock.method(fs, "rmSync", () => {
    throw new Error("in use");
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(close(first), /in use/);
    assert.deepEqual(state().tabs.map(({ url }) => url), ["https://example.org/"]);
    await assert.rejects(async () => cleanup?.(), /in use/);
    assert.deepEqual(state().tabs, []);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});

test("closes tabs after each answer when the settings say so, but not while the person works in one", async () => {
  const { agent, endTurn, calls, change, state } = start({ sites: "any", closeTabs: "answer" });
  const reader = await agent("reader", true);
  await reader.use("open", { url: "https://example.com/" });
  const asking = reader.use("ask_user", { tab: 1, message: "Please sign in" });
  while (!calls("handoff").length) await settle();
  await endTurn(reader);
  assert.equal(state().tabs.length, 1);
  change({ handoff: "continued" });
  await asking;
  while (!reader.messages.length) await settle();
  await endTurn(reader);
  assert.deepEqual(state().tabs, []);
});

test("opens agents with damaged settings, but no sites", async () => {
  const { agent, create, calls } = start("damaged");
  assert.equal(await create({}), undefined);
  const reader = await agent("reader", true);
  assert.equal((await reader.use("open", { url: "https://example.com/" })).isError, true);
  assert.deepEqual(calls("navigate"), []);
});

test("tells the state of the connection", async () => {
  const connected = start({}, { agents: [{ name: "codex" }] });
  const { state, version, browsers, otherAgents } = await connected.check();
  assert.deepEqual([state, version, browsers, otherAgents], ["connected", "0.5.2", ["Chrome"], ["codex"]]);
  await cleanup?.();

  const waiting = start({}, { connected: false });
  const answer = await waiting.check();
  assert.equal(answer.state, "disconnected");
  assert.match(answer.detail ?? "", /extension/);
  await cleanup?.();

  const { check, calls, change } = start({}, { running: false });
  assert.equal((await check()).state, "disconnected");
  while (!calls("tabs").length) await settle();
  change({ running: true });
  assert.equal((await check()).state, "connected");
});

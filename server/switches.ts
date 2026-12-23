/** Which agents have the browser. An agent's own switch, kept in its metadata, decides; the settings only preset it. */
import type { PluginHookContext, PluginServerContext } from "@getpaseo/plugin/server";
import { AGENT_KEY, type Settings } from "../shared/settings.ts";
import { INSTRUCTIONS, type createTools } from "./tools.ts";

type Paseo = PluginHookContext["paseo"];

/** For an agent that has its switch on but gets no tools: otherwise nobody would tell the person why. */
const NO_TOOLS = `The user has turned on their own Chrome for you, but Paseo gives you no tools from plugins, so you cannot use it. When they ask for Chrome or their browser, tell them why: either "Enable tools" is off in Paseo's settings for this host, under "Tools & prompts", or this kind of agent cannot take such tools. After turning "Enable tools" on they have to switch Chrome off and on again next to the message box. Do not look for another way into their browser.`;

export function addSwitches(
  server: PluginServerContext,
  {
    readSettings,
    tools,
    release,
  }: {
    readSettings: () => Promise<Settings>;
    tools: Pick<ReturnType<typeof createTools>, "list">;
    /** Ends what an agent is doing in the browser. */
    release: (agentId: string) => Promise<void>;
  },
) {
  /**
   * Open agents: with the browser's tools, without them, or due to get them when their work is done. Those that are
   * switched on while Paseo gives them no tools are `refused`.
   */
  const open = new Map<string, "with" | "without" | "due" | "refused">();

  server.addHook("agent.create.before", async ({ request }, { paseo }) => {
    if (request.metadata?.[AGENT_KEY] !== undefined) return;
    const { agents, projects } = await readSettings();
    if (agents === "chosen") return;
    if (agents === "projects") {
      if (!request.workspaceId) return;
      // An error here would keep the agent from being created.
      const workspace = await paseo.workspaces.ref(request.workspaceId).refresh().catch(() => null);
      if (!projects.some((id) => id === workspace?.projectId)) return;
    }
    return { ...request, metadata: { ...request.metadata, [AGENT_KEY]: true } };
  });

  server.addHook("agent.open.before", async ({ request }) => {
    if (request.purpose === "history") return;
    open.delete(request.agentId);
    const { tools: takesTools, appendSystemPrompt: takesPrompt } = request.capabilities;
    if (request.background) return;
    const on = request.metadata[AGENT_KEY] === true;
    open.set(request.agentId, !on ? "without" : takesTools ? "with" : "refused");
    if (!on || (!takesTools && !takesPrompt)) return;
    return {
      ...request,
      ...(takesTools && { tools: [...request.tools, ...tools.list(await readSettings())] }),
      ...(takesPrompt && {
        appendSystemPrompt: [...(request.appendSystemPrompt ?? []), takesTools ? INSTRUCTIONS : NO_TOOLS],
      }),
    };
  });

  /** Brings an open agent in line with its switch. Returns true when it was busy and will change later. */
  async function update(agentId: string, paseo: Paseo): Promise<boolean> {
    const agent = paseo.agents.ref(agentId);
    await agent.refresh();
    const on = agent.metadata?.[AGENT_KEY] === true;
    const state = open.get(agentId);
    if (state === "with") {
      // Its tools check the switch themselves, so it need not reopen.
      if (!on) await release(agentId);
      return false;
    }
    // Off and on again reopens it: Paseo may give it tools by then.
    if (state === "refused" && on) return false;
    if (!state || !on || agent.archivedAt) {
      if (state) open.set(agentId, "without");
      return false;
    }
    // Only reopening gives an agent new tools, and that ends whatever it is doing.
    if (agent.status !== "running" && agent.status !== "initializing" && !(await agent.backgroundWork.list()).length) {
      await agent.reload();
      return false;
    }
    open.set(agentId, "due");
    return state === "without";
  }

  server.addHook("agent.turn.after", async ({ agent }, { paseo }) => {
    if (open.get(agent.id) !== "due") return;
    // Not awaited: the agent may already be on its next turn, and a hook has 30 seconds.
    paseo.agents
      .ref(agent.id)
      .waitForFinish()
      .then(() => update(agent.id, paseo))
      .catch((error: unknown) => console.error("Could not give an agent the browser:", error));
  });

  server.addHook("agent.close.after", async ({ agent }) => void open.delete(agent.id));

  /** Call this after a switch has changed. */
  return async (paseo: Paseo) => {
    const later = await Promise.all([...open.keys()].map((agentId) => update(agentId, paseo)));
    return { later: later.includes(true) };
  };
}

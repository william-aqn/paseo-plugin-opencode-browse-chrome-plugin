/** Decides which sites an agent may open, and asks the person when the settings leave it to them. */
import { randomUUID } from "node:crypto";
import type { PluginHookAgent } from "@getpaseo/plugin/server";
import type { SiteRequest } from "../shared/contracts.ts";
import type { Settings } from "../shared/settings.ts";
import { notify } from "./notify.ts";
import { covers, isLocal, isWeb, siteOf } from "./sites.ts";
import { type TurnCall, Waiting } from "./waiting.ts";

interface Request extends SiteRequest {
  agent: PluginHookAgent;
  answered: boolean;
  answer(allow: boolean): void;
  waiting: Waiting<boolean>;
}

export type Permission =
  | "allowed"
  /** The person said no. */
  | "refused"
  /** Agents may open listed sites only, and this is not one of them. */
  | "unlisted"
  | "unanswered";

export function createAccess(readSettings: () => Promise<Settings>) {
  /** What the person answered for single agents. It lasts until the agent is archived or the plugin restarts. */
  const answers = new Map<string, Map<string, boolean>>();
  /** Open requests, and answered ones that the agent has not heard of yet. */
  const requests = new Map<string, Request>();
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());

  /** The only sites an agent may open; undefined when any site will do. */
  async function sitesFor(agentId: string): Promise<string[] | undefined> {
    const { sites, allowed } = await readSettings();
    if (sites === "any") return undefined;
    const answered = sites === "ask" ? [...(answers.get(agentId) ?? [])].filter(([, allow]) => allow) : [];
    return [...answered.map(([site]) => site), ...allowed];
  }

  /** Whether an agent may use an address as things stand, without asking. */
  async function allows(agentId: string, address: string): Promise<boolean> {
    const sites = await sitesFor(agentId);
    if (sites) return sites.some((site) => covers(site, address));
    if (!isWeb(address)) return false;
    // "Any site" means the web. A page could send the agent to the person's router or to a program on this computer.
    if (!isLocal(address)) return true;
    const { allowed } = await readSettings();
    return answers.get(agentId)?.get(siteOf(address)) === true || allowed.some((site) => covers(site, address));
  }

  function ask(address: string, site: string, call: TurnCall): Request {
    let answer!: (allow: boolean) => void;
    const answered = new Promise<boolean>((resolve) => (answer = resolve));
    const request: Request = {
      id: randomUUID(),
      site,
      url: address,
      agent: call.agent,
      answered: false,
      answer,
      waiting: new Waiting(answered, call, (allow) => {
        // The question can have been taken back after the answer.
        if (!requests.delete(request.id)) return undefined;
        return allow ? `The user allowed ${site} in Chrome. Go on with it.` : `The user did not allow ${site} in Chrome.`;
      }),
    };
    requests.set(request.id, request);
    changed();
    notify(call, `site:${site}`, {
      en: `Wants to open ${site} in your Chrome`,
      ru: `Просит открыть ${site} в вашем Chrome`,
    });
    return request;
  }

  /** Takes back an agent's requests. */
  function cancel(agentId: string) {
    for (const [id, { agent }] of requests) if (agent.id === agentId) requests.delete(id);
    changed();
  }

  return {
    sitesFor,
    allows,

    /** Gets permission to open an address, waiting up to `time` milliseconds for the person's answer. */
    async request(address: string, call: TurnCall, time: number): Promise<Permission> {
      const { agent } = call;
      const site = siteOf(address);
      let request = [...requests.values()].find((item) => item.agent.id === agent.id && item.site === site);
      if (!request) {
        if (await allows(agent.id, address)) return "allowed";
        if ((await readSettings()).sites === "listed") return "unlisted";
        if (answers.get(agent.id)?.get(site) === false) return "refused";
        request = ask(address, site, call);
      }
      const allow = await request.waiting.wait(time, call);
      if (allow === undefined) return "unanswered";
      requests.delete(request.id);
      if (!allow) return "refused";
      // The settings may have changed since the question.
      return (await allows(agent.id, address)) ? "allowed" : "unlisted";
    },

    /** The person's answer to a request. */
    answer(id: string, allow: boolean) {
      const request = requests.get(id);
      if (!request) return;
      const { agent, site } = request;
      answers.set(agent.id, (answers.get(agent.id) ?? new Map<string, boolean>()).set(site, allow));
      request.answered = true;
      request.answer(allow);
      changed();
    },

    /** Calls `listener` with the open requests of an agent and of those it started, now and on every change. */
    watch(agentId: string, listener: (requests: SiteRequest[]) => void): () => void {
      const send = () =>
        listener(
          [...requests.values()]
            .filter(({ agent, answered }) => !answered && [agent.id, agent.parentAgentId].includes(agentId))
            .map(({ id, site, url }) => ({ id, site, url })),
        );
      listeners.add(send);
      send();
      return () => void listeners.delete(send);
    },

    cancel,

    /** Lets an agent ask again about what the person refused: their next message may be a change of mind. */
    endTurn(agentId: string) {
      const given = answers.get(agentId);
      for (const [site, allow] of given ?? []) if (!allow) given?.delete(site);
    },

    /** Drops the questions and answers of an agent that is gone for good. */
    forget(agentId: string) {
      cancel(agentId);
      answers.delete(agentId);
    },

    /** Whether an agent waits for an answer or has yet to hear of it. */
    asks: (agentId: string) => [...requests.values()].some(({ agent }) => agent.id === agentId),
  };
}

export type Access = ReturnType<typeof createAccess>;

import { rmSync } from "node:fs";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createAccess } from "./server/access.ts";
import { createBrowse } from "./server/browse.ts";
import { createConnectionCheck } from "./server/connection.ts";
import { makePictureFolder } from "./server/pictures.ts";
import { addSwitches } from "./server/switches.ts";
import { createTools } from "./server/tools.ts";
import { answerSiteRequest, applySwitches, checkConnection, siteRequests } from "./shared/contracts.ts";
import { type Settings, settings } from "./shared/settings.ts";

export default function contribute(server: PluginServerContext) {
  const saved = server.registerSettings(settings);
  /** Unreadable settings allow nothing: agents still start, and the settings screen offers to reset them. */
  async function readSettings(): Promise<Settings> {
    const state = await saved.read().catch(() => undefined);
    if (state?.status === "ready") return state.values;
    return { ...settings.schema.parse({}), sites: "listed", actions: false };
  }

  const browse = createBrowse();
  const access = createAccess(readSettings);
  const pictures = makePictureFolder();
  const tools = createTools({ browse, access, readSettings, pictures });

  async function release(agentId: string) {
    access.cancel(agentId);
    await tools.release(agentId);
  }

  const updateAgents = addSwitches(server, { readSettings, tools, release });

  server.addHook("agent.turn.after", async ({ agent }) => {
    access.endTurn(agent.id);
    const { closeTabs } = await readSettings();
    if (closeTabs === "answer" && !tools.waits(agent.id) && !access.asks(agent.id)) await tools.closeTabs(agent.id);
  });
  // Paseo also closes agents that nobody has used for an hour. The answer to a question brings such an agent back, so
  // the questions stay.
  server.addHook("agent.close.after", async ({ agent }) => {
    await tools.release(agent.id).finally(() => tools.deletePictures(agent.id));
  });
  server.addHook("agent.archive.after", async ({ agent }) => access.forget(agent.id));

  server.handle(checkConnection, createConnectionCheck(browse));
  server.handle(applySwitches, (_, { paseo }) => updateAgents(paseo));
  server.handle(siteRequests, ({ agentId }, { push }) => access.watch(agentId, push));
  server.handle(answerSiteRequest, ({ id, allow }) => {
    access.answer(id, allow);
    return {};
  });

  return async () => {
    // Paseo ends the plugin after two seconds, so neither waits for the other.
    const closed = tools.stop();
    try {
      rmSync(pictures, { recursive: true, force: true });
    } finally {
      await closed;
    }
  };
}

import type { Connection } from "../shared/contracts.ts";
import { type Browse, BrowseError } from "./browse.ts";

const system: Connection["system"] = process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux";

/** Makes the check that tells the state of OpenCode Browse on this computer. */
export function createConnectionCheck(browse: Browse): () => Promise<Connection> {
  let starting: Promise<void> | undefined;
  /** Why browse's service did not start. */
  let problem: string | undefined;

  /** A browser can connect only while the service runs. This waits for the browser too, which takes up to half a minute. */
  async function start() {
    try {
      await browse.tabs();
      problem = undefined;
    } catch (error) {
      problem = error instanceof BrowseError && error.kind === "service" ? error.message : undefined;
    }
    starting = undefined;
  }

  return async () => {
    try {
      const status = await browse.status();
      if (status.running) problem = undefined;
      else starting ??= start();
      return {
        system,
        state: status.connected ? "connected" : problem ? "failed" : "disconnected",
        version: status.version,
        browsers: status.browsers,
        detail: problem ?? status.nextStep,
        otherAgents: status.agents,
      };
    } catch (error) {
      if (!(error instanceof BrowseError)) throw error;
      const nothing = { system, browsers: [], otherAgents: [] };
      return error.kind === "not-installed"
        ? { ...nothing, state: "missing" }
        : { ...nothing, state: "failed", detail: error.message };
    }
  };
}

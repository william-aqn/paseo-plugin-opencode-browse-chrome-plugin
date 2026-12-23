import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** The agent metadata that turns the browser on (`true`) or off (`false`) for one agent. */
export const AGENT_KEY = "opencode-browse-chrome.enabled";

const SITE = /^(\[[\da-f:.]+\]|[^\s/:?#@[\]*%\\]+)(:\d{1,5})?$/i;

/** What a person types or pastes, such as `https://www.example.com/page`, as a site: `example.com`, `localhost:3000`. */
export function siteFrom(text: string): string | undefined {
  const site = text
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/, "")
    .replace(/^(\*|www)\./, "");
  return SITE.test(site) ? site : undefined;
}

export const MAX_SITES = 90;

export const settings = defineSettings({
  id: "chrome",
  scope: "host",
  version: 1,
  schema: z.object({
    /** Which new agents start with the browser on. The switch in the message box changes it for one agent. */
    agents: z.enum(["chosen", "projects", "all"]).default("chosen"),
    projects: z.array(z.string()).default([]),
    sites: z.enum(["ask", "listed", "any"]).default("ask"),
    /** Sites every agent may open, subdomains included. browse takes at most 100 per tab. */
    allowed: z.array(z.string().max(260).regex(SITE)).max(MAX_SITES).default([]),
    /** Whether agents may click and type, not only read. */
    actions: z.boolean().default(true),
    closeTabs: z.enum(["agent", "answer"]).default("agent"),
  }),
});

export type Settings = z.output<typeof settings.schema>;

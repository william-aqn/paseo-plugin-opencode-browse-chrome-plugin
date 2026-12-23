import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

const connectionSchema = z.object({
  /** The host computer's system, for the setup steps. */
  system: z.enum(["linux", "macos", "windows"]),
  /** `missing`: no `browse` command. `disconnected`: no browser. `failed`: the command did not work; see `detail`. */
  state: z.enum(["missing", "disconnected", "connected", "failed"]),
  version: z.string().optional(),
  browsers: z.array(z.string()),
  /** browse's own words about what is wrong or what to do next, in English. */
  detail: z.string().optional(),
  /** Agents that also have browse's own tools, which this plugin does not limit. */
  otherAgents: z.array(z.string()),
});

export type Connection = z.output<typeof connectionSchema>;

export const checkConnection = defineRpc({
  name: "connection.check",
  input: z.object({}),
  output: connectionSchema,
});

const siteRequestSchema = z.object({ id: z.string(), site: z.string(), url: z.string() });

export type SiteRequest = z.output<typeof siteRequestSchema>;

/** The sites an agent, or one it started, waits for permission to open. Sends the whole list on every change. */
export const siteRequests = defineSubscription({
  name: "site.requests",
  input: z.object({ agentId: z.string() }),
  event: z.array(siteRequestSchema),
});

export const answerSiteRequest = defineRpc({
  name: "site.answer",
  input: z.object({ id: z.string(), allow: z.boolean() }),
  output: z.object({}),
});

/** Brings running agents in line with their switch. `later`: one of them is busy and changes when it finishes. */
export const applySwitches = defineRpc({
  name: "agents.apply",
  input: z.object({}),
  output: z.object({ later: z.boolean() }),
});

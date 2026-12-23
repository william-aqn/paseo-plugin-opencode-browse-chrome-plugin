import type { AgentToolContext } from "@getpaseo/plugin/server";

// The app's language is not known here; the computer's own is the best guess.
const russian = Intl.DateTimeFormat().resolvedOptions().locale.startsWith("ru");

/** Tells the person that an agent waits for them. */
export function notify({ agent, notifications }: AgentToolContext, key: string, body: { en: string; ru: string }) {
  notifications
    .send({
      title: agent.title ?? "Chrome",
      body: russian ? body.ru : body.en,
      key,
      // A helper agent's chat has no place for questions, so they are shown in the chat of the agent that started it.
      open: { type: "agent", agentId: agent.parentAgentId ?? agent.id },
    })
    .catch((error: unknown) => console.error("Could not notify the user:", error));
}

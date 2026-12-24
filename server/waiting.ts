/**
 * Something only the person can finish, in their own time. Some agents cut a tool call off after about a minute, so one
 * call waits only for a while and the next goes on waiting for the same thing. When the agent has stopped waiting by the
 * time the result comes, it gets a message instead.
 */
import { setTimeout as sleep } from "node:timers/promises";
import type { AgentToolContext } from "@getpaseo/plugin/server";

export class Waiting<T> {
  readonly #result: Promise<T>;
  #calls = 0;
  #taken = false;

  /** `late` is called when the agent has not taken the result. It returns a message for the agent, if it needs one. */
  constructor(
    result: Promise<T>,
    { agent, paseo }: AgentToolContext,
    late: (value: T) => string | undefined | Promise<string | undefined>,
  ) {
    this.#result = result;
    const deliver = async (value: T) => {
      if (this.#calls > 0) return;
      const ref = paseo.agents.ref(agent.id);
      // A running agent may be about to call again and find the result itself.
      await ref.waitForFinish().catch(() => undefined);
      const message = this.#taken ? undefined : await late(value);
      if (message) await ref.send(message, { activeTurnBehavior: "queue" });
    };
    result.then(deliver).catch((error: unknown) => console.error("Could not tell the agent about an answer:", error));
  }

  /** The result, or undefined when it has not come in `time` milliseconds. */
  async wait(time: number, signal: AbortSignal): Promise<T | undefined> {
    const done = new AbortController();
    this.#calls++;
    try {
      const value = await Promise.race([
        this.#result,
        sleep(time, undefined, { signal: AbortSignal.any([signal, done.signal]) }),
      ]);
      this.#taken ||= value !== undefined;
      return value;
    } finally {
      this.#calls--;
      done.abort();
    }
  }
}

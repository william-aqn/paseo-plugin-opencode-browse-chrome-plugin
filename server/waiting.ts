/**
 * Something only the person can finish, in their own time. No agent waits that long in one tool call: some cut it off
 * after about a minute, and Codex can end its turn and leave the call behind. So one call waits only for a while, and the
 * next goes on waiting for the same thing. When the agent's turn has ended by the time the result comes, it gets a
 * message instead.
 */
import { setTimeout as sleep } from "node:timers/promises";
import type { AgentToolContext } from "@getpaseo/plugin/server";

export interface TurnCall extends AgentToolContext {
  /** The agent's turn when the call began; undefined when a helper of the agent made it between turns. */
  turn: string | undefined;
}

/** The turn an agent is in; undefined between turns. */
export async function turnOf({ agent, paseo }: AgentToolContext): Promise<string | undefined> {
  const handle = paseo.agents.ref(agent.id);
  await handle.refresh().catch(() => undefined);
  return handle.activeTurn?.turnId;
}

export class Waiting<T> {
  readonly #result: Promise<T>;
  readonly #calls: Promise<unknown>[] = [];
  #taken = false;

  /** `late` is called when no call has taken the result. It returns a message for the agent, if it needs one. */
  constructor(
    result: Promise<T>,
    { agent, paseo }: AgentToolContext,
    late: (value: T) => string | undefined | Promise<string | undefined>,
  ) {
    this.#result = result;
    const handle = paseo.agents.ref(agent.id);
    const deliver = async (value: T) => {
      // The calls that wait now come first.
      await Promise.allSettled(this.#calls);
      while (!this.#taken) {
        const status = await handle.waitForFinish().then((end) => end.status, () => undefined);
        if (status !== "permission" && status !== "timeout") break;
        // The agent asks for an approval, perhaps to go on waiting here. Its turn is not over then.
        await sleep(1_000);
      }
      const message = this.#taken ? undefined : await late(value);
      if (message) await handle.send(message, { activeTurnBehavior: "queue" });
    };
    result.then(deliver).catch((error: unknown) => console.error("Could not tell the agent about an answer:", error));
  }

  /** The result, or undefined when it has not come in `time` milliseconds or nobody would hear it from this call. */
  wait(time: number, call: TurnCall): Promise<T | undefined> {
    const answer = this.#answer(time, call);
    this.#calls.push(answer);
    return answer;
  }

  async #answer(time: number, call: TurnCall): Promise<T | undefined> {
    const done = new AbortController();
    try {
      const value = await Promise.race([
        this.#result,
        sleep(time, undefined, { signal: AbortSignal.any([call.signal, done.signal]) }),
      ]);
      // An agent that has ended the turn of this call no longer listens to it.
      if (value === undefined || (await turnOf(call)) !== call.turn) return undefined;
      this.#taken = true;
      return value;
    } finally {
      done.abort();
    }
  }
}

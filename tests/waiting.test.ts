import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { type TurnCall, Waiting } from "../server/waiting.ts";

/** A result for an agent in `turn`. Whoever waits for the end of the turn hears `status`, and hears it at once. */
function start(turn: string | undefined, status: string, result = Promise.resolve("done")) {
  const messages: string[] = [];
  const agent = {
    activeTurn: turn ? { turnId: turn } : null,
    refresh: () => sleep(5),
    waitForFinish: async () => ({ status }),
    send: async (text: string) => void messages.push(text),
  };
  const call = {
    agent: { id: "reader" },
    paseo: { agents: { ref: () => agent } },
    signal: new AbortController().signal,
    turn,
  } as unknown as TurnCall;
  const waiting = new Waiting(result, call, (value) => `It is ${value}.`);
  return { messages, wait: () => waiting.wait(1_000, call), endTurn: () => void (status = "idle") };
}

test("leaves the result to the call that the person has yet to approve", async () => {
  const { messages, wait, endTurn } = start("1", "permission");
  await sleep(50);
  assert.equal(await wait(), "done");
  endTurn();
  await sleep(1_200);
  assert.deepEqual(messages, []);
});

test("sends the result when the person does not approve the call", async () => {
  const { messages, endTurn } = start("1", "permission");
  await sleep(50);
  assert.deepEqual(messages, []);
  endTurn();
  await sleep(1_200);
  assert.deepEqual(messages, ["It is done."]);
});

test("gives the result to a helper that works on after the agent's turn", async () => {
  const { messages, wait } = start(undefined, "idle", sleep(20, "done"));
  assert.equal(await wait(), "done");
  await sleep(50);
  assert.deepEqual(messages, []);
});

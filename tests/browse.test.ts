import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, test } from "node:test";
import { BrowseError, findBrowse, parseOutput } from "../server/browse.ts";
import { chrome, inChrome } from "./chrome.ts";
import { fakeBrowse } from "./fake-browse.ts";

let fake: ReturnType<typeof fakeBrowse> | undefined;
afterEach(() => {
  fake?.stop();
  fake = undefined;
});

const kind = (expected: string) => (error: unknown) => error instanceof BrowseError && error.kind === expected;

test("finds the command in browse's own folders before PATH and skips xdg-open", async () => {
  const home = join(import.meta.dirname, "home");
  const usr = join(import.meta.dirname, "usr");
  const files: Record<string, string> = {
    [join(home, ".local", "bin", "browse")]: join(home, ".local", "bin", "browse"),
    [join(usr, "browse")]: join(usr, "xdg-open"),
  };
  const resolve = async (path: string) => files[path] ?? Promise.reject(new Error("no such file"));
  const find = (env: NodeJS.ProcessEnv) => findBrowse({ platform: "linux", env, home, resolve });

  assert.equal(await find({ PATH: usr }), join(home, ".local", "bin", "browse"));
  delete files[join(home, ".local", "bin", "browse")];
  assert.equal(await find({ PATH: usr }), undefined);
  files[join(home, "custom", "bin", "browse")] = "browse";
  assert.equal(await find({ OPENCODE_BROWSER_HOME: join(home, "custom") }), join(home, "custom", "bin", "browse"));
  assert.equal(await find({ PATH: "relative" }), undefined);
});

test("looks for browse.exe on Windows", async () => {
  const seen: string[] = [];
  const resolve = async (path: string) => {
    seen.push(path);
    throw new Error("no such file");
  };
  await findBrowse({ platform: "win32", env: {}, home: import.meta.dirname, resolve });
  assert.ok(seen.length > 0 && seen.every((path) => path.endsWith("browse.exe")));
});

test("reads JSON on one line or many, with notes after it", () => {
  assert.deepEqual(parseOutput('{\n  "tab": 3\n}\nWarning: went elsewhere\nWarning: twice\n'), {
    value: { tab: 3 },
    notes: "Warning: went elsewhere\nWarning: twice",
  });
  assert.deepEqual(parseOutput('"a \\"quoted\\" } string"\r\n'), { value: 'a "quoted" } string', notes: "" });
  assert.throws(() => parseOutput("Something went wrong"), kind("output"));
  assert.throws(() => parseOutput(""), kind("output"));
});

test("passes arguments unchanged", async () => {
  fake = fakeBrowse();
  const args = { text: `quotes " ' \\ and %PATH% $HOME \`x\` & | > \n новая строка`, list: [1, null] };
  await fake.browse.json("press", args);
  assert.deepEqual(fake.calls("press"), [args]);
  await assert.rejects(fake.browse.json("press", { text: "x".repeat(200_000) }), kind("arguments"));
});

test("tells a tool's own error from an unknown tool", async () => {
  fake = fakeBrowse();
  await assert.rejects(fake.browse.json("navigate", { url: "https://example.com/", tab: 9 }), {
    kind: "tool",
    message: "No tab 9",
  });
  await assert.rejects(fake.browse.text("teleport"), kind("unsupported"));
});

test("does not wait for a service that keeps the output open", async () => {
  fake = fakeBrowse();
  const started = Date.now();
  assert.deepEqual((await fake.browse.json("leave_service")).value, { ok: true });
  assert.ok(Date.now() - started < 5_000);
});

test("stops the command on a timeout and on the caller's signal", async () => {
  fake = fakeBrowse();
  await assert.rejects(fake.browse.text("hang", {}, { timeout: 500 }), kind("timeout"));
  const reason = new Error("stopped by the caller");
  await assert.rejects(fake.browse.text("hang", {}, { signal: AbortSignal.any([AbortSignal.timeout(300)]) }), {
    name: "TimeoutError",
  });
  await assert.rejects(fake.browse.text("hang", {}, { signal: AbortSignal.abort(reason) }), reason);
});

test("reports the state of the command, the service and the browser", async () => {
  fake = fakeBrowse({ agents: [{ name: "OpenCode" }] });
  assert.deepEqual(await fake.browse.status(), {
    version: "0.5.2",
    running: true,
    connected: true,
    browsers: ["Chrome"],
    nextStep: undefined,
    agents: ["OpenCode"],
  });
  fake.change({ connected: false });
  assert.match((await fake.browse.status()).nextStep ?? "", /extension/);
  fake.change({ running: false });
  assert.deepEqual(await fake.browse.status(), {
    version: "0.5.2",
    running: false,
    connected: false,
    browsers: [],
    nextStep: undefined,
    agents: ["OpenCode"],
  });
});

test("reads a page's main text and closes its tab", async () => {
  const main = "The article. ".repeat(20).trim();
  fake = fakeBrowse({
    warning: "went elsewhere",
    pages: { "https://example.com/": { title: "Example", text: `Menu\n${main}`, main } },
  });
  const page = await fake.browse.readPage("https://example.com/", { limit: 11 });
  assert.equal(page.title, "Example");
  assert.equal(page.text, "The article");
  assert.equal(page.length, main.length);
  assert.equal(page.status, 200);
  assert.equal(page.notes, "Warning: went elsewhere");
  assert.deepEqual(fake.state().tabs, []);
});

test("reads the main part of a real page", { skip: !chrome && "Chrome is not installed here" }, async () => {
  fake = fakeBrowse();
  await fake.browse.readPage("https://example.com/");
  const scripts = fake.calls("eval").map(({ expression }) => String(expression));

  const first = "First. ".repeat(40);
  const second = "Second. ".repeat(40);
  const answers = await inChrome({
    main: { html: `Menu<main>${first}</main>`, scripts },
    "main with little text": { html: "Menu<main>First.</main>", scripts },
    "main that shows": { html: `Menu<main hidden>${first}</main><main>${second}</main>`, scripts },
    article: { html: `Menu<article>${first}</article>`, scripts },
    articles: { html: `Menu<article>${first}</article><article>${second}</article>`, scripts },
    empty: { html: "", scripts },
  });
  const words = Object.entries(answers).map(([page, [answer]]) => {
    const { text } = answer as { text: string };
    return [page, ["Menu", "First", "Second"].filter((word) => text.includes(word)).join()];
  });
  assert.deepEqual(Object.fromEntries(words), {
    main: "First",
    "main with little text": "Menu,First",
    "main that shows": "Second",
    article: "First",
    articles: "Menu,First,Second",
    empty: "",
  });
});

test("waits for a read-only tab to load", async () => {
  fake = fakeBrowse();
  await fake.browse.open("https://example.com/", { readOnly: true });
  assert.equal(fake.calls("wait_for").length, 1);
  assert.equal(fake.calls("navigate")[0]?.readOnly, true);
});

test("opens web pages only", async () => {
  fake = fakeBrowse();
  await assert.rejects(fake.browse.open("file:///etc/passwd"), kind("arguments"));
  await assert.rejects(fake.browse.open("javascript:alert(1)"), kind("arguments"));
  assert.deepEqual(fake.calls("navigate"), []);
});

test("takes pages one at a time and closes each tab, also after an error or a cancel", async () => {
  fake = fakeBrowse();
  const { withPage } = fake.browse;
  let open = 0;
  let most = 0;
  const work = async () => {
    most = Math.max(most, ++open);
    await new Promise((resolve) => setTimeout(resolve, 50));
    open--;
  };
  const cancel = new AbortController();
  const results = await Promise.allSettled([
    withPage("https://example.com/1", work),
    withPage("https://example.com/2", async () => {
      throw new Error("the work failed");
    }),
    withPage(
      "https://example.com/3",
      async () => {
        cancel.abort(new Error("cancelled"));
        await work();
      },
      { signal: cancel.signal },
    ),
    withPage("https://example.com/4", work),
  ]);
  assert.deepEqual(
    results.map((result) => (result.status === "rejected" ? String(result.reason.message) : "done")),
    ["done", "the work failed", "cancelled", "done"],
  );
  assert.equal(most, 1);
  assert.deepEqual(fake.state().tabs, []);
  assert.equal(fake.calls("navigate").length, 4);
});

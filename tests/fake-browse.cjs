/**
 * A stand-in for the `browse` command of OpenCode Browse 0.5.2, so that tests need neither the program nor a browser.
 * The command is Node itself under the name `browse`; it loads this file through NODE_OPTIONS (see fake-browse.ts). The
 * tabs, the pages and the calls it got live in the JSON file named by FAKE_BROWSE_STATE.
 */
const { spawn } = require("node:child_process");
const { mkdirSync, readFileSync, rmdirSync, writeFileSync } = require("node:fs");
const Module = require("node:module");
const { basename, dirname } = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const vm = require("node:vm");

const file = process.env.FAKE_BROWSE_STATE;
const name = process.argv[1] && basename(process.argv[1]);

/** Changes the state under a lock: the commands of one test can run at the same time. */
async function update(change) {
  for (;;) {
    try {
      mkdirSync(`${file}.lock`);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      await sleep(5);
    }
  }
  try {
    const state = JSON.parse(readFileSync(file, "utf8"));
    const result = change(state);
    writeFileSync(file, JSON.stringify(state));
    return result;
  } finally {
    rmdirSync(`${file}.lock`);
  }
}

const print = (value) => console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
const fail = (message) => {
  print(message);
  process.exitCode = 1;
};

function refusal(rules, address) {
  const { hostname, host, port, protocol } = new URL(address);
  const wanted = port || (protocol === "https:" ? "443" : "80");
  const allowed = rules?.some((rule) => {
    const [, wildcard, site, only] = /^(\*\.)?(.*?)(?::(\d+))?$/.exec(rule);
    return (!only || only === wanted) && (hostname === site || (wildcard && hostname.endsWith(`.${site}`)));
  });
  return !rules || allowed ? undefined : `${host} is not in the allowed origins (${rules.join(", ")})`;
}

/** The page at an address, following a redirect the way browse does: it stops at a site that is not allowed. */
function visit(state, tab, address) {
  const page = state.pages[address] ?? {};
  const url = page.redirect ?? address;
  const reason = refusal(tab.allowedOrigins, url);
  if (reason) return `Domain allowlist: tab ${tab.tab} started to navigate to ${url}, but ${reason}; browse stopped it. Ask the user before going elsewhere.`;
  tab.url = url;
  tab.title = state.pages[url]?.title ?? "A page";
}

const tools = {
  tabs: ({ action, tab, group }) =>
    update((state) => {
      const picked = state.tabs.filter((item) => (group ? item.group === group : tab ? item.tab === tab : true));
      if (action === "list") return print({ tabs: picked });
      state.tabs = state.tabs.filter((item) => !picked.includes(item));
      print({ closed: picked.map((item) => item.tab) });
    }),

  navigate: ({ url, tab: id, group, allowedOrigins, readOnly }) =>
    update((state) => {
      let tab = state.tabs.find((item) => item.tab === id);
      if (id && !tab) return fail(`No tab ${id}`);
      if (tab?.readOnly) return fail("browse blocked navigate: this tab is read-only.");
      const isNew = !tab;
      tab ??= { tab: state.next++, title: "", lent: false, group, allowedOrigins, readOnly };
      const reason = refusal(tab.allowedOrigins, url);
      if (reason) return fail(`browse blocked navigate: the new tab has a domain allowlist and ${reason}.`);
      const stopped = visit(state, tab, url);
      if (stopped) return fail(stopped);
      if (isNew) state.tabs.push(tab);
      const { status = 200, challenge } = state.pages[tab.url] ?? {};
      print({ tab: tab.tab, browser: "chrome", url: tab.url, title: tab.title, ...(readOnly ? {} : { status, challenge }) });
      if (state.warning) print(`Warning: ${state.warning}`);
    }),

  wait_for: ({ text }) => (text === "never" ? fail("Timed out waiting for text") : print({ ok: true, waitedMs: 1 })),

  eval: ({ tab: id, expression }) =>
    update((state) => {
      const tab = state.tabs.find((item) => item.tab === id);
      if (!tab) return fail(`No tab ${id}`);
      const { text = "Some text", main, alert } = state.pages[tab.url] ?? {};
      if (alert) return fail(`An alert dialog is open: "${alert}". The page is paused until it is answered: call dialog with action "accept" or "dismiss".`);
      const document = { title: tab.title, body: { innerText: text }, querySelector: () => (main ? { innerText: main } : null) };
      print(JSON.stringify(vm.runInNewContext(expression, { document, location: { href: tab.url } })));
    }),

  snapshot: ({ tab: id }) =>
    update((state) => print(state.pages[state.tabs.find((item) => item.tab === id)?.url]?.outline ?? '- button "Save" [ref=e1]')),

  click: ({ tab: id, ref }) =>
    update((state) => {
      const tab = state.tabs.find((item) => item.tab === id);
      const target = state.pages[tab.url]?.links?.[ref];
      const stopped = target && visit(state, tab, target);
      print({ clicked: ref, url: tab.url, ...(target && !stopped ? { navigated: true, title: tab.title } : {}) });
      if (stopped) print(`Warning: ${stopped}`);
    }),

  fill: ({ ref, value }) => print({ filled: [{ target: ref, value }] }),
  press: ({ key }) => print({ pressed: key }),
  scroll: ({ to, deltaY }) => print({ scrollY: deltaY ?? 0, atBottom: to === "bottom" }),

  dialog: ({ tab: id, action }) =>
    update((state) => {
      const page = state.pages[state.tabs.find((item) => item.tab === id)?.url];
      if (!page?.alert) return fail("No dialog is open on this tab.");
      print({ handled: { type: "alert", message: page.alert, action } });
      delete page.alert;
    }),


  async screenshot() {
    const path = process.argv[process.argv.indexOf("--output") + 1];
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
    print(path);
  },

  async handoff({ tab, message }) {
    await update((state) => {
      state.tabs.find((item) => item.tab === tab).handoff = { message };
    });
    for (;;) {
      const outcome = await update((state) => state.handoff);
      if (outcome) return outcome === "continued" ? print({ outcome, tab }) : fail({ outcome, tab });
      await sleep(20);
    }
  },

  /** Not a browse tool: keeps running until it is stopped. */
  hang: () => sleep(60_000),

  /** Not a browse tool: leaves a process behind that keeps the output open, as browse's service does on Windows. */
  leave_service() {
    spawn(process.env.FAKE_BROWSE_NODE, ["-e", "setTimeout(() => {}, 6000)"], {
      detached: true,
      env: { ...process.env, NODE_OPTIONS: "" },
      stdio: ["ignore", "inherit", "inherit"],
    }).unref();
    print({ ok: true });
  },
};

async function main() {
  if (name === "status") {
    const { connected, running = true, agents = [] } = JSON.parse(readFileSync(file, "utf8"));
    const setup = { installed: true, version: "0.5.2", executable: "browse", agents };
    if (!running) return print({ relay: { running: false, endpoint: "http://127.0.0.1:19988" }, setup });
    return print({
      connected,
      pairingState: connected ? "connected" : "not-seen",
      ...(connected ? {} : { nextStep: "Open Chrome and add the browse extension." }),
      relay: { running: true, endpoint: "http://127.0.0.1:19988" },
      extension: { connected, browsers: connected ? [{ id: "chrome", name: "Chrome", connected: true }] : [] },
      setup,
    });
  }
  const args = JSON.parse(process.argv[process.argv.indexOf("--json") + 1]);
  await update((state) => state.calls.push([name, args]));
  if (!tools[name]) {
    console.error(`Unknown command or tool: ${name}. Run \`browse --help\`.`);
    process.exitCode = 2;
    return;
  }
  await tools[name](args);
}

Module.runMain = main;

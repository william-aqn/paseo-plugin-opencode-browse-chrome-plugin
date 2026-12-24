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
      // Windows says EPERM while another command gives the lock back.
      if (!["EEXIST", "EPERM"].includes(error.code)) throw error;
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

/** The state without the lock, or nothing while another command writes it. */
function peek() {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {}
}

const print = (value) => console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
const fail = (message) => {
  print(message);
  process.exitCode = 1;
};

/** Why a tab with a list of sites may not show an address. `local` is the reason when only a wildcard allows a site. */
function refusal(rules, address, local) {
  if (!rules) return;
  const { hostname, host, port, protocol } = new URL(address);
  const wanted = port || (protocol === "https:" ? "443" : "80");
  const matching = rules.filter((rule) => {
    const [, wildcard, site, only] = /^(\*\.)?(.*?)(?::(\d+))?$/.exec(rule);
    return (!only || only === wanted) && (hostname === site || (wildcard && hostname.endsWith(`.${site}`)));
  });
  if (!matching.length) return `${host} is not in the allowed origins (${rules.join(", ")})`;
  return matching.every((rule) => rule.startsWith("*.")) ? local : undefined;
}

/** Takes a tab to an address and on to where that redirects. Returns what browse says when it stops at a site that is not allowed. */
function visit(state, tab, address) {
  const ask = "Ask the user before going elsewhere.";
  const stopped = refusal(tab.allowedOrigins, address);
  if (stopped) return `Domain allowlist: tab ${tab.tab} started to navigate to ${address}, but ${stopped}; browse stopped it. ${ask}`;
  const url = state.pages[address]?.redirect ?? address;
  const reason = refusal(tab.allowedOrigins, url);
  Object.assign(tab, reason ? { url: "about:blank", title: "" } : { url, title: state.pages[url]?.title ?? "A page" });
  if (reason) return `Domain allowlist: tab ${tab.tab} went to ${url}, but ${reason}; browse sent the tab back to about:blank. ${ask}`;
}

/** Takes a tab to where its page goes by itself. Returns what browse says about it later. */
function drift(state, tab) {
  const { next } = state.pages[tab.url] ?? {};
  const stopped = next && visit(state, tab, next);
  if (stopped) tab.warnings.push(stopped);
  return stopped;
}

/** What browse answers to nearly everything while the page has a message box open. */
function boxOn(state, tab) {
  const { alert } = state.pages[tab?.url] ?? {};
  return alert && `An alert dialog is open: ${JSON.stringify(alert)}. The page is paused until it is answered: call dialog with action "accept" or "dismiss".`;
}

const tools = {
  tabs: ({ action, tab, group }) =>
    update((state) => {
      const picked = state.tabs.filter((item) => (group ? item.group === group : tab ? item.tab === tab : true));
      if (action === "list") return print({ tabs: picked });
      const closed = picked.filter((item) => item.tab !== state.stuck).map((item) => item.tab);
      state.tabs = state.tabs.filter((item) => !closed.includes(item.tab));
      if (closed.length === picked.length) return print({ closed });
      // Closing some of the tabs counts as success.
      const failed = [{ tab: state.stuck, error: "the browser didn't close it within 10 s" }];
      (closed.length ? print : fail)({ closed, failed });
    }),

  async navigate({ url, tab: id, group, allowedOrigins, readOnly }) {
    const opened = await update((state) => {
      const old = state.tabs.find((item) => item.tab === id);
      if (id && !old) return fail(`No tab ${id}`);
      if (old?.readOnly) return fail("browse blocked navigate: this tab is read-only.");
      if (boxOn(state, old)) return fail(boxOn(state, old));
      const { names } = state;
      const local = names && `${new URL(url).hostname} resolves to the private address ${names}; allow it by naming that exact host`;
      const reason = refusal(old ? old.allowedOrigins : allowedOrigins, url, local);
      if (reason) return fail(`browse blocked navigate: the new tab has a domain allowlist and ${reason}.`);
      const { broken, slow } = state.pages[url] ?? {};
      if (broken && !readOnly) return fail(`Navigation to ${url} failed: net::ERR_NAME_NOT_RESOLVED`);
      const tab = old ?? { tab: state.next++, url: "about:blank", title: "", lent: false, group, allowedOrigins, readOnly, warnings: [] };
      if (!old) state.tabs.push(tab);
      // Read-only tabs open straight at the address, and browse leaves them open when that fails.
      if (broken) return fail(`Opened tab ${tab.tab}, but loading ${url} failed: net::ERR_NAME_NOT_RESOLVED`);
      return { tab: tab.tab, slow };
    });
    if (!opened) return;
    if (opened.slow === "never") await sleep(60_000);
    await update((state) => {
      const tab = state.tabs.find((item) => item.tab === opened.tab);
      if (opened.slow) {
        const warning = `The navigation to ${url} did not finish; it is still loading, and the tab still shows ${tab.url}.`;
        return print({ pending: url, url: tab.url, tab: tab.tab, warning });
      }
      const stopped = visit(state, tab, url);
      // The tab stays open. For a read-only one this is only a warning.
      if (stopped && !tab.readOnly) return fail(stopped);
      const { status = 200, challenge } = state.pages[tab.url] ?? {};
      print({ tab: tab.tab, browser: "chrome", url: tab.url, title: tab.title, ...(tab.readOnly ? {} : { status, challenge }) });
      tab.warnings.push(...[stopped, state.warning].filter(Boolean));
    });
    return opened.tab;
  },

  wait_for: ({ tab: id, text }) =>
    update((state) => {
      const stopped = text && drift(state, state.tabs.find((item) => item.tab === id));
      if (stopped || text === "never") return fail("Timed out waiting for text");
      print({ ok: true, waitedMs: 1 });
    }),

  eval: ({ tab: id, expression }) =>
    update((state) => {
      const tab = state.tabs.find((item) => item.tab === id);
      if (!tab) return fail(`No tab ${id}`);
      if (boxOn(state, tab)) return fail(boxOn(state, tab));
      const { text = "Some text", main } = state.pages[tab.url] ?? {};
      // There is nothing to scroll here. The scripts run in real pages in chrome.ts.
      if (expression.includes("scrollBy")) {
        const atBottom = expression.includes("top: area.scrollHeight");
        return print(JSON.stringify({ moved: true, atBottom }));
      }
      const document = {
        title: tab.title,
        body: { innerText: text },
        querySelectorAll: (selector) => (main && selector.startsWith("main") ? [{ innerText: main, checkVisibility: () => true }] : []),
      };
      print(JSON.stringify(vm.runInNewContext(expression, { document, location: { href: tab.url } })));
    }),

  snapshot: ({ tab: id }) =>
    update((state) => print(state.pages[state.tabs.find((item) => item.tab === id)?.url]?.outline ?? '- button "Save" [ref=e1]')),

  click: ({ tab: id, ref }) =>
    update((state) => {
      const tab = state.tabs.find((item) => item.tab === id);
      const { links, outline } = state.pages[tab.url] ?? {};
      const target = links?.[ref];
      if (target === "gone") return fail(`No element matches ref ${ref}\n\nFresh snapshot (use these refs, no need to call snapshot again):\n${outline}`);
      const stopped = target && visit(state, tab, target);
      const { alert } = state.pages[tab.url] ?? {};
      const dialog = alert && { type: "alert", message: alert, pending: true, next: 'call dialog with action "accept" or "dismiss"; the page is paused until then' };
      print({ clicked: ref, url: tab.url, ...(target && !stopped ? { navigated: true, ...(dialog ? { dialog } : { title: tab.title }) } : {}) });
      if (stopped) tab.warnings.push(stopped);
    }),

  fill: ({ ref, value }) => print({ filled: [{ target: ref, value }] }),
  press: ({ key }) => print({ pressed: key }),

  dialog: ({ tab: id, action }) =>
    update((state) => {
      const page = state.pages[state.tabs.find((item) => item.tab === id)?.url];
      if (!page?.alert) return fail("No dialog is open on this tab.");
      print({ handled: { type: "alert", message: page.alert, action } });
      delete page.alert;
    }),

  async screenshot({ tab: id }) {
    await update((state) => void drift(state, state.tabs.find((item) => item.tab === id)));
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
      // The plugin can stop this command at any moment, and a lock would stay behind.
      const outcome = peek()?.handoff;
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
    const { connected, running = true, agents = [] } = await update((state) => state);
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
  const used = (await tools[name](args)) ?? args.tab;
  // The next answer about a tab carries what has happened in it.
  await update((state) => {
    const tab = state.tabs.find((item) => item.tab === used);
    for (const warning of tab?.warnings?.splice(0) ?? []) print(`Warning: ${warning}`);
  });
}

Module.runMain = main;

/**
 * Uses the person's own browser from Node through OpenCode Browse (https://github.com/anomalyco/browse):
 * finds the `browse` command, calls its tools, understands what they print, and reads web pages one at a time.
 *
 * This file depends on Node only, not on the rest of the plugin: copy it into another plugin's `server/` folder.
 * Written against OpenCode Browse 0.5.2.
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const MAX_OUTPUT = 32 * 1024 * 1024;
/** browse cuts a result over 100 000 characters, and JSON takes up to two for each line break or quote. */
const MAX_TEXT = 45_000;
/** Opening a page can include starting browse's service and waiting for the browser to connect to it. */
const START_ALLOWANCE = 60_000;

export type BrowseErrorKind =
  /** There is no usable `browse` command on this computer. */
  | "not-installed"
  /** The tool ran and reported a problem; the message is browse's own. */
  | "tool"
  /** This version of browse has no such tool. */
  | "unsupported"
  /** browse's background service did not answer. */
  | "service"
  | "timeout"
  /** The arguments do not fit on a command line. */
  | "arguments"
  /** browse printed something this module does not understand. */
  | "output";

export class BrowseError extends Error {
  readonly kind: BrowseErrorKind;

  constructor(kind: BrowseErrorKind, message: string) {
    super(message);
    this.name = "BrowseError";
    this.kind = kind;
  }
}

interface FindOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** The real path of an executable file; rejects when there is none. */
  resolve?: (path: string) => Promise<string>;
}

const executable = async (path: string) => {
  await access(path, constants.X_OK);
  return realpath(path);
};

/**
 * The `browse` command of OpenCode Browse, or undefined. Its own folders come before PATH: a program started from a
 * desktop menu often gets a short PATH, and another program there may be called `browse` too.
 */
export async function findBrowse({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  resolve = executable,
}: FindOptions = {}): Promise<string | undefined> {
  const folders = [
    env.OPENCODE_BROWSER_HOME && join(env.OPENCODE_BROWSER_HOME, "bin"),
    env.XDG_BIN_HOME,
    join(home, ".local", "bin"),
    ...(env.PATH ?? env.Path ?? "").split(delimiter),
    join(home, ".bun", "bin"),
  ];
  for (const folder of folders) {
    if (!folder || !isAbsolute(folder)) continue;
    // On Windows npm adds only `browse.cmd`. That would need cmd.exe, which reinterprets characters in the arguments.
    const path = join(folder, platform === "win32" ? "browse.exe" : "browse");
    const target = await resolve(path).catch(() => undefined);
    // Debian and Ubuntu ship /usr/bin/browse as another name of xdg-open.
    if (target && basename(target) !== "xdg-open") return path;
  }
  return undefined;
}

/**
 * The JSON value a tool printed and the text after it: browse adds notes such as `Warning: …` on lines of their own, and
 * the JSON itself can take one line or many.
 */
export function parseOutput(output: string): { value: unknown; notes: string } {
  const lines = output.trim().split("\n");
  for (let end = lines.length; end > 0; end--) {
    try {
      return { value: JSON.parse(lines.slice(0, end).join("\n")), notes: lines.slice(end).join("\n").trim() };
    } catch {
      // The last of these lines is not part of the JSON.
    }
  }
  throw new BrowseError("output", `browse did not answer with JSON: ${output.trim().slice(0, 300) || "(nothing)"}`);
}

/** Why a signal was aborted. React Native's types, which every plugin's project has, leave `reason` out. */
const reasonOf = (signal?: AbortSignal) => (signal as { reason?: unknown } | undefined)?.reason;

export interface CallOptions {
  /** Stops the command. browse then cancels what it was doing for it. */
  signal?: AbortSignal;
  /** How long the command may run, in milliseconds (default 60 000). */
  timeout?: number;
  /** Where a tool that makes an image saves it. */
  output?: string;
}

interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function run(command: string, args: string[], { signal, timeout = 60_000 }: CallOptions): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) throw reasonOf(signal);
    const child = spawn(command, args, { cwd: homedir(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const output: Buffer[] = [];
    let size = 0;
    let stderr = "";
    let failure: unknown;
    let settle: NodeJS.Timeout | undefined;
    const release = () => {
      child.stdout.destroy();
      child.stderr.destroy();
    };
    const stop = (reason: unknown) => {
      if (failure !== undefined) return;
      failure = reason;
      // Only this command: the service it may have started belongs to every program that uses browse.
      child.kill("SIGKILL");
      release();
    };
    const abort = () => stop(reasonOf(signal));
    const timer = setTimeout(
      () => stop(new BrowseError("timeout", `browse did not finish in ${Math.round(timeout / 1000)} s`)),
      timeout,
    );
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => {
      settle?.refresh();
      size += chunk.length;
      if (size > MAX_OUTPUT) stop(new BrowseError("output", "browse printed too much"));
      else output.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      settle?.refresh();
      stderr = (stderr + chunk.toString("utf8")).slice(-4_000);
    });
    // On Windows the service started by the first call inherits these pipes and keeps them open, so "close" would never
    // come: once the command itself has exited and nothing more arrives, stop listening.
    child.once("exit", () => {
      settle = setTimeout(release, 250);
    });
    child.once("error", (error) => {
      failure ??= error;
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      clearTimeout(settle);
      signal?.removeEventListener("abort", abort);
      if (failure !== undefined) reject(failure);
      else resolve({ code, stdout: Buffer.concat(output).toString("utf8"), stderr });
    });
  });
}

/** Windows takes about 32 000 characters per command line, Linux 128 KiB per argument. */
function fitsCommandLine(json: string) {
  return process.platform === "win32"
    ? json.length + (json.match(/["\\]/g)?.length ?? 0) < 30_000
    : Buffer.byteLength(json) < 120_000;
}

export interface BrowseStatus {
  version?: string;
  /** Whether browse's background service is running. Asking does not start it. */
  running: boolean;
  /** Whether a browser is connected and ready. */
  connected: boolean;
  /** Names of the connected browsers. */
  browsers: string[];
  /** What browse suggests doing when no browser is connected. */
  nextStep?: string;
  /** Agents that have browse's own tools in their configuration, so they use the browser without this module. */
  agents: string[];
}

export interface OpenOptions {
  /** Navigate this tab instead of opening a new one. */
  tab?: number;
  /** A label for the new tab and the pop-ups it opens, to list or close them together. */
  group?: string;
  /** Sites the tab may show, such as `*.example.com`; browse refuses the others. */
  allowedOrigins?: string[];
  /** Refuse input and navigation in this tab. */
  readOnly?: boolean;
  /** How long the page may load, in milliseconds (default 30 000). A slow page is returned as it is, not refused. */
  timeout?: number;
  signal?: AbortSignal;
}

export interface OpenedPage {
  tab: number;
  url: string;
  title?: string;
  /** The HTTP status, when known. */
  status?: number;
  /** Set when the site shows a human check or blocks the visit. */
  challenge?: unknown;
  /** The address still loading when the time was up. */
  pending?: string;
  /** Anything else browse said about the page. */
  notes?: string;
}

export interface PageText {
  url: string;
  title: string;
  text: string;
  /** Length of the whole text; more than `text.length` when it was cut. */
  length: number;
  /** Anything else browse said, for example that it kept the page from going to another site. */
  notes?: string;
}

export interface BrowseTab {
  tab: number;
  url: string;
  title: string;
  group?: string;
  allowedOrigins?: string[];
  readOnly?: boolean;
  /** Set while the tab waits for the person to finish something. */
  handoff?: { message: string };
}

/**
 * Runs in the page. It is fixed text: nothing from the caller but two numbers goes in. It leaves out menus and the like
 * when the page marks one part as the main one.
 */
const pageText = (offset: number, limit: number) => `(() => {
  const shown = (selector) => [...document.querySelectorAll(selector)].filter((part) => part.checkVisibility());
  const mains = shown("main, [role=main]");
  const parts = mains.length ? mains : shown("article");
  const inner = (parts.length === 1 && parts[0].innerText?.trim()) || "";
  const text = (inner.length > 200 ? inner : (document.body?.innerText ?? "").trim()).replace(/\\n{3,}/g, "\\n\\n");
  return { url: location.href, title: document.title, length: text.length, text: text.slice(${offset}, ${offset + limit}) };
})()`;

const list = <T>(value: unknown) => (Array.isArray(value) ? (value as T[]) : []);
const lines = (...parts: (string | undefined)[]) => parts.filter(Boolean).join("\n") || undefined;

/**
 * A connection to the person's browser. Pass `command` to skip the search for the `browse` command, and `pause` to
 * change the rest between pages read by `withPage` and `readPage` (default 1 000 ms).
 */
export function createBrowse({ command, pause = 1_000 }: { command?: string; pause?: number } = {}) {
  let queue: Promise<unknown> = Promise.resolve();

  async function text(tool: string, args: Record<string, unknown> = {}, options: CallOptions = {}): Promise<string> {
    const path = command ?? (await findBrowse());
    if (!path) throw new BrowseError("not-installed", "OpenCode Browse is not installed on this computer");
    const json = JSON.stringify(args);
    if (!fitsCommandLine(json)) throw new BrowseError("arguments", "This is too long for one call; send it in parts");
    const extra = options.output ? ["--output", options.output] : [];
    const { code, stdout, stderr } = await run(path, [tool, "--json", json, ...extra], options);
    if (code === 0) return stdout;
    const message = stdout.trim() || stderr.trim().replace(/^browse: /, "") || `browse exited with code ${code}`;
    throw new BrowseError(code === 2 ? "unsupported" : code === 4 ? "service" : "tool", message);
  }

  async function json<T = unknown>(tool: string, args?: Record<string, unknown>, options?: CallOptions) {
    const { value, notes } = parseOutput(await text(tool, args, options));
    return { value: value as T, notes };
  }

  /** Opens a page in a background tab, or navigates `tab`. The caller closes the tab. */
  async function open(url: string, options: OpenOptions = {}): Promise<OpenedPage> {
    const { signal, timeout = 30_000, ...rest } = options;
    if (!/^https?:$/.test(new URL(url).protocol)) throw new BrowseError("arguments", "Only http and https pages can be opened");
    // "settle" also waits a moment for pages that build themselves with scripts.
    const { value, notes } = await json<OpenedPage & { warning?: string }>(
      "navigate",
      { url, timeout, waitUntil: "settle", ...rest },
      { signal, timeout: timeout + START_ALLOWANCE },
    );
    if (typeof value?.tab !== "number") throw new BrowseError("output", "browse did not say which tab it opened");
    const { tab, title, status, challenge, pending, warning } = value;
    let later: string | undefined;
    if (rest.readOnly) {
      // browse returns a read-only tab at once, before the page has loaded.
      const loading = json("wait_for", { tab, load: "settle", timeout }, { signal, timeout: timeout + 10_000 });
      later = await loading.then((loaded) => loaded.notes, (error: Error) => error.message);
      if (signal?.aborted) throw reasonOf(signal);
    }
    return { tab, url: value.url ?? url, title, status, challenge, pending, notes: lines(warning, notes, later) };
  }

  /** The visible text of a page: its main part, or everything when it has none. At most 45 000 characters per call. */
  async function read(
    tab: number,
    { offset = 0, limit = MAX_TEXT, signal }: { offset?: number; limit?: number; signal?: AbortSignal } = {},
  ): Promise<PageText> {
    const expression = pageText(Math.max(0, Math.trunc(offset)), Math.min(MAX_TEXT, Math.max(1, Math.trunc(limit))));
    const { value, notes } = await json<PageText | null>("eval", { tab, expression, timeout: 20_000 }, { signal });
    if (typeof value?.text !== "string") throw new BrowseError("output", "browse did not return the page's text");
    return { ...value, notes: lines(notes) };
  }

  async function tabs(group?: string, options?: CallOptions): Promise<BrowseTab[]> {
    const { value } = await json<{ tabs?: BrowseTab[] }>("tabs", { action: "list", group }, options);
    return list<BrowseTab>(value?.tabs).filter((tab) => !group || tab.group === group);
  }

  /** Closes tabs by id, or every tab opened with a label together with its pop-ups. */
  async function close(target: { tab: number } | { group: string }): Promise<void> {
    type Closed = { failed?: { tab: number; error: string }[] };
    // browse closes them one after another and gives each 10 seconds.
    const { value } = await json<Closed>("tabs", { action: "close", ...target }, { timeout: 25_000 });
    // browse reports success when at least one tab has closed.
    const failed = list<{ tab: number; error: string }>(value?.failed);
    if (failed.length) throw new BrowseError("tool", failed.map(({ tab, error }) => `Tab ${tab} did not close: ${error}`).join("\n"));
  }

  async function status(options?: CallOptions): Promise<BrowseStatus> {
    const path = command ?? (await findBrowse());
    if (!path) throw new BrowseError("not-installed", "OpenCode Browse is not installed on this computer");
    const { code, stdout, stderr } = await run(path, ["status", "--json"], { timeout: 20_000, ...options });
    if (code !== 0) throw new BrowseError("service", stderr.trim() || stdout.trim() || `browse exited with code ${code}`);
    const value = parseOutput(stdout).value as {
      connected?: boolean;
      nextStep?: string | null;
      relay?: { running?: boolean };
      extension?: { browsers?: { name?: string; id?: string; connected?: boolean }[] };
      setup?: { version?: string; agents?: { name?: string }[] };
    };
    if (!value.setup || !value.relay) throw new BrowseError("output", `${path} is not OpenCode Browse`);
    return {
      version: value.setup.version,
      running: value.relay.running !== false,
      connected: value.connected === true,
      browsers: list<{ name?: string; id?: string; connected?: boolean }>(value.extension?.browsers)
        .filter((browser) => browser.connected !== false)
        .map((browser) => browser.name ?? browser.id ?? "Browser"),
      nextStep: value.nextStep ?? undefined,
      agents: list<{ name?: string }>(value.setup.agents).flatMap(({ name }) => name ?? []),
    };
  }

  /**
   * Opens a page, runs `work` with it and closes its tabs whatever happens. Pages take turns: a second call waits for
   * the first, so many calls do not flood a site from the person's address and account.
   */
  function withPage<T>(url: string, work: (page: OpenedPage) => Promise<T>, options: OpenOptions = {}): Promise<T> {
    const { signal } = options;
    return new Promise<T>((resolve, reject) => {
      const abort = () => reject(reasonOf(signal));
      if (signal?.aborted) return abort();
      signal?.addEventListener("abort", abort, { once: true });
      queue = queue.then(async () => {
        if (signal?.aborted) return;
        const group = `${options.group ?? "reader"}-${randomUUID().slice(0, 8)}`;
        const outcome = await open(url, { ...options, group })
          .then(work)
          .then(
            (value) => () => resolve(value),
            (error: unknown) => () => reject(error),
          );
        // By label, so it also closes pop-ups and a tab whose opening was cut short. The caller's signal must not stop it.
        await close({ group }).catch(() => undefined);
        signal?.removeEventListener("abort", abort);
        outcome();
        await sleep(pause);
      });
    });
  }

  /** Reads one page and closes it. Check `challenge` and `status` before trusting the text. */
  function readPage(url: string, options: OpenOptions & { limit?: number } = {}): Promise<OpenedPage & PageText> {
    const { limit, ...rest } = options;
    const work = async (page: OpenedPage) => {
      const text = await read(page.tab, { limit, signal: rest.signal });
      return { ...page, ...text, notes: lines(page.notes, text.notes) };
    };
    return withPage(url, work, rest);
  }

  return { text, json, open, read, tabs, close, status, withPage, readPage };
}

export type Browse = ReturnType<typeof createBrowse>;

import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBrowse } from "../server/browse.ts";

export interface FakePage {
  title?: string;
  text?: string;
  main?: string;
  /** The text of a message box that the page has open. */
  alert?: string;
  outline?: string;
  status?: number;
  challenge?: unknown;
  redirect?: string;
  /** Where the page goes by itself while somebody waits for a text on it or takes its picture. */
  next?: string;
  /** Its site has not answered when browse stops waiting, or browse waits for good. */
  slow?: boolean | "never";
  /** It does not load. */
  broken?: boolean;
  /** Where a click on a control leads, or `gone` for a control that the page no longer has. */
  links?: Record<string, string>;
}

export interface FakeState {
  connected: boolean;
  running?: boolean;
  agents?: { name: string }[];
  next: number;
  tabs: {
    tab: number;
    url: string;
    title: string;
    group?: string;
    allowedOrigins?: string[];
    readOnly?: boolean;
    warnings?: string[];
    /** What the person is asked to do in it. */
    handoff?: { message: string };
  }[];
  pages: Record<string, FakePage>;
  calls: [tool: string, args: Record<string, unknown>][];
  warning?: string;
  handoff?: string;
  /** A tab that does not close. */
  stuck?: number;
  /** The address that every site's name leads to. */
  names?: string;
}

/** OpenCode Browse's folder with a command in it, which is Node under another name. */
const home = mkdtempSync(join(tmpdir(), "fake-browse-"));
mkdirSync(join(home, "bin"));
// On Windows making links needs special rights.
if (process.platform === "win32") copyFileSync(process.execPath, join(home, "bin", "browse.exe"));
else symlinkSync(process.execPath, join(home, "bin", "browse"));
// Windows keeps the file of a program for a moment after the program has ended.
process.once("exit", () => rmSync(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));

/** Puts the stand-in for the `browse` command where the plugin looks for it. Call `stop` when done. */
export function fakeBrowse(initial: Partial<FakeState> = {}) {
  const file = join(home, `${randomUUID()}.json`);
  /** Reads the state and changes it, under the lock that the stand-in uses too. */
  function update(patch?: Partial<FakeState>): FakeState {
    for (const end = Date.now() + 10_000; ; ) {
      try {
        mkdirSync(`${file}.lock`);
        break;
      } catch (error) {
        // Windows says EPERM while a command gives the lock back.
        if (!["EEXIST", "EPERM"].includes((error as NodeJS.ErrnoException).code!) || Date.now() > end) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
      }
    }
    try {
      const state = { ...JSON.parse(readFileSync(file, "utf8")), ...patch };
      if (patch) writeFileSync(file, JSON.stringify(state));
      return state;
    } finally {
      rmdirSync(`${file}.lock`);
    }
  }
  writeFileSync(file, JSON.stringify({ connected: true, next: 1, tabs: [], pages: {}, calls: [], ...initial }));
  const variables = {
    OPENCODE_BROWSER_HOME: home,
    FAKE_BROWSE_STATE: file,
    FAKE_BROWSE_NODE: process.execPath,
    NODE_OPTIONS: `--require ${JSON.stringify(join(import.meta.dirname, "fake-browse.cjs"))}`,
  };
  Object.assign(process.env, variables);
  return {
    browse: createBrowse({ pause: 0 }),
    state: () => update(),
    change: (patch: Partial<FakeState>) => void update(patch),
    /** The arguments of every call of one tool so far. */
    calls: (tool: string) => update().calls.flatMap(([name, args]) => (name === tool ? [args] : [])),
    stop() {
      for (const name of Object.keys(variables)) delete process.env[name];
    },
  };
}

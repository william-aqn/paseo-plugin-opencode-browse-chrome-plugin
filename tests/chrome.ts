import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

/** Google Chrome, if this computer has it. */
export const chrome = [
  `${process.env.ProgramFiles}\\Google\\Chrome\\Application\\chrome.exe`,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
].find(existsSync);

export interface RealPage {
  html: string;
  /** What to run in the page, one after another. */
  scripts: string[];
  /** The control that browse calls a script with when the call has a ref. */
  start?: string;
}

/**
 * Runs scripts in real pages, as browse does, and returns their answers. Every page is a frame in one page, which opens
 * in a Chrome of its own: without a window and with an empty profile.
 */
export async function inChrome(pages: Record<string, RealPage>): Promise<Record<string, unknown[]>> {
  assert(chrome);
  const folder = mkdtempSync(join(tmpdir(), "real-chrome-"));
  const text = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");
  const page = `<!doctype html><body><script type="module">
    const answers = {};
    for (const [name, { html, scripts, start }] of Object.entries(${text(pages)})) {
      const frame = document.createElement("iframe");
      frame.width = 900;
      frame.height = 500;
      frame.srcdoc = html;
      const loaded = new Promise((done) => (frame.onload = done));
      document.body.append(frame);
      await loaded;
      answers[name] = [];
      for (const script of scripts) {
        const value = frame.contentWindow.eval("(" + script + ")");
        answers[name].push(await (typeof value === "function" ? value(start && frame.contentDocument.querySelector(start)) : value));
      }
      frame.remove();
    }
    document.body.textContent = encodeURIComponent(JSON.stringify(answers));
  </script>`;
  writeFileSync(join(folder, "page.html"), page);
  try {
    const { stdout } = await promisify(execFile)(
      chrome,
      [
        "--headless=new",
        "--dump-dom",
        "--virtual-time-budget=60000",
        "--no-first-run",
        "--disable-background-networking",
        "--disable-sync",
        `--user-data-dir=${join(folder, "profile")}`,
        pathToFileURL(join(folder, "page.html")).href,
      ],
      { timeout: 60_000 },
    );
    return JSON.parse(decodeURIComponent(/<body>([^<]*)<\/body>/.exec(stdout)?.[1] ?? ""));
  } finally {
    // Chrome's last processes hold their files for a moment.
    rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}

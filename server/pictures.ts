/** The folder for screenshots, inside the computer's temporary one. Its name tells which process it belongs to. */
import { lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function runs(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

/**
 * Makes a new private folder, and deletes those that a plugin left behind because it was killed, as when the computer is
 * turned off.
 */
export function makePictureFolder(): string {
  for (const name of readdirSync(tmpdir())) {
    const pid = Number(/^opencode-browse-chrome-(\d+)-/.exec(name)?.[1]);
    if (!pid || runs(pid)) continue;
    const folder = join(tmpdir(), name);
    try {
      // On Linux everybody shares the temporary folder.
      if (process.getuid && lstatSync(folder).uid !== process.getuid()) continue;
      rmSync(folder, { recursive: true, force: true });
    } catch (error) {
      console.error("Could not delete old screenshots:", error);
    }
  }
  return mkdtempSync(join(tmpdir(), `opencode-browse-chrome-${process.pid}-`));
}

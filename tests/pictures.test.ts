import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makePictureFolder } from "../server/pictures.ts";

test("deletes the pictures of a plugin that was killed, and no others", () => {
  const { pid } = spawnSync(process.execPath, ["--version"]);
  const [left, used] = [pid, process.pid].map((id) => {
    const folder = mkdtempSync(join(tmpdir(), `opencode-browse-chrome-${id}-`));
    writeFileSync(join(folder, "picture.png"), "");
    return folder;
  });
  const folders = [left, used, makePictureFolder()] as string[];
  assert.deepEqual(folders.map((folder) => existsSync(folder)), [false, true, true]);
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

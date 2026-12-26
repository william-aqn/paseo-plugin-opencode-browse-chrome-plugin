# Chrome via OpenCode Browse

A [Paseo](https://paseo.sh) plugin that gives agents the Chrome browser you already use, with the sites you are signed in to. It works through [OpenCode Browse](https://github.com/anomalyco/browse), so there is no second browser and no remote debugging port.

![An agent asks to open a site in Chrome](assets/question.png)

OpenCode Browse can add its tools to your agents by itself. The plugin adds what that lacks:

- a switch for each agent, instead of the browser for all agents at once;
- a question before each new site, or a fixed list of sites;
- tabs that belong to one agent and close after it;
- a settings screen that shows whether the browser is connected and how to set it up.

[OVERVIEW.md](OVERVIEW.md) says what agents can do, where data goes and which risks remain. По-русски: [OVERVIEW.ru.md](OVERVIEW.ru.md).

Version 0.1.0 has been tried in Paseo 0.22.4 on Windows with Codex agents and a stand-in for OpenCode Browse 0.5.2. It has not been tried with a real browser or with other agents yet.

## Install

1. In Paseo open **Settings → Plugins** and turn on **Enable plugins** if it is off. On the **Browse** tab search for `opencode browse`, select **Install** and confirm. Paseo asks whether to allow the plugin in this app. Select **Allow**.

   This installs the version approved for the [Paseo catalog](https://paseo.sh/plugins/william-aqn/opencode-browse-chrome). For the latest one choose **Install from source** in the **⋯** menu instead and paste this:

   ```text
   git:william-aqn/paseo-plugin-opencode-browse-chrome-plugin
   ```

   Both install `main`. For this branch use [its own command](#install-this-branch-abliterated) instead.

2. Install OpenCode Browse on the computer where Paseo runs. The plugin's settings show the same command.

   Linux and macOS, in a terminal:

   ```bash
   curl -fsSL https://opencode.ai/browse/install | bash -s -- --agent none
   ```

   Windows, in PowerShell:

   ```powershell
   & ([scriptblock]::Create((irm https://opencode.ai/browse/install.ps1))) --agent none
   ```

   `--agent none` keeps it from giving your agents its own tools, which know nothing of the limits set here.

3. Add the [browse extension](https://chromewebstore.google.com/detail/mfnicocicmmlkpjnaffgihfjhdgjkdjg) to Chrome. The command above opens its page.
4. Open the plugin's settings. The first line changes to "Connected: Chrome".

Then turn on the globe next to the message box and ask, for example, "Open my orders in Chrome and tell me what arrives this week". Codex in its default mode also asks about each new tool: choose "Always allow" there.

![The plugin's settings](assets/settings.png)

### Install this branch (`abliterated`)

This branch lets agents wait for a captcha solver extension in Chrome to solve a human check (Cloudflare Turnstile, reCAPTCHA and the like), then read the page again instead of handing the tab to the user. Signing in, passwords, one-time codes and payments still stay with the user.

From GitHub:

```bash
paseo plugin install github:william-aqn/paseo-plugin-opencode-browse-chrome-plugin --ref abliterated
```

Or from a local checkout of this branch:

```bash
paseo plugin install /absolute/path/to/paseo-plugin-opencode-browse-chrome-plugin
```

If the plugin is already installed under the same ID, remove it first with `paseo plugin remove opencode-browse-chrome` (this also deletes its settings).

To update, name the branch again:

```bash
paseo plugin update opencode-browse-chrome --ref abliterated
```

Paseo does not remember the branch. Without `--ref`, or with `--all`, it [compares with `main`](https://paseo.sh/docs/reference/plugins#cli-reference): it does not see new commits here, and once `main` gets new ones it offers to switch the plugin to `main`, where human checks go to the user again. For a local checkout run `git pull` there and then `paseo plugin reload opencode-browse-chrome`.

## Use the browser from your own plugin

[server/browse.ts](server/browse.ts) needs nothing but Node: no screen, no settings, no other file of this plugin. Copy it into the `server/` folder of your plugin.

```ts
// server/news.ts
import { BrowseError, createBrowse } from "./browse";

const chrome = createBrowse();

/** Reads a page in the person's Chrome and closes its tab whatever happens. */
export async function readNews(url: string) {
  try {
    const { title, text, challenge } = await chrome.readPage(url);
    if (challenge) return { problem: "The site checks for humans. Wait for the captcha solver extension or open it in Chrome yourself first." };
    return { title, text };
  } catch (error) {
    if (error instanceof BrowseError && error.kind === "not-installed")
      return { problem: "Install OpenCode Browse first." };
    throw error;
  }
}
```

For more than one step in a page, use `withPage`. It closes the tab too:

```ts
const text = await chrome.withPage("https://example.com/", async ({ tab }) => {
  console.log(await chrome.text("snapshot", { tab })); // the page's controls, each with a ref
  await chrome.text("click", { tab, ref: "e12" });
  return (await chrome.read(tab)).text;
});
```

| Function | What it does |
| --- | --- |
| `findBrowse()` | Finds the `browse` command, even if Paseo was started from a menu with a short `PATH`. It skips `/usr/bin/browse` of Debian and Ubuntu, which is another program. |
| `status()` | Tells whether a browser is connected. Starts nothing. |
| `readPage(url)` | Opens a page in a background tab, returns the text of its main part and closes the tab. |
| `withPage(url, work)` | Opens a page, runs your steps and closes the tab. |
| `open`, `read`, `tabs`, `close` | The single steps, when you want to keep a tab open. You close it. |
| `text(tool, args)`, `json(tool, args)` | Calls any other tool of browse. `json` copes with the notes that browse prints after its JSON. |

- `readPage` and `withPage` take pages one at a time with a pause of a second, so that a long list does not flood a site from the person's account.
- A page can lead elsewhere, ask for a sign-in or answer too late. Look at `url`, `status`, `challenge`, `pending` and `notes`, which has browse's warnings, before you rely on the text.
- Every failure is a `BrowseError`, and its `kind` says which: `not-installed`, `tool`, `unsupported`, `service`, `timeout`, `arguments` or `output`.
- A request from a plugin's screen has 30 seconds in Paseo, and a page can take longer. Start the reading in the background and let the screen ask for the result.
- The module sets no limits of its own. Pass `allowedOrigins` and `readOnly` if an address or a step comes from an agent or from a page. Some VPN programs give every site a stand-in address, and browse takes that for one of the person's own network. It then refuses a site that only a wildcard such as `*.example.com` allows: name the exact host.

## Develop

Needs Node 22.18 or later.

```bash
npm install
npm run typecheck
npm test
paseo plugin install /absolute/path/to/this/folder
```

The tests need neither OpenCode Browse nor your browser: [tests/fake-browse.cjs](tests/fake-browse.cjs) stands in for the command. The scripts that run in pages are also tried in Google Chrome, if the computer has it, without a window and with an empty profile. GitHub runs the tests on Linux, macOS and Windows.

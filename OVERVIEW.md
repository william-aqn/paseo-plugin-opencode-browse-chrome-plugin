Gives agents in Paseo the Chrome browser you already use, with the sites you are signed in to. An agent can open a page in a background tab, read it, click, fill in fields, take a screenshot and close the tab. You decide which agents may do this and which sites they may open.

This helps with sites that need your account, and with sites that do not let you sign in from a separate browser.

## How it works

The plugin works through [OpenCode Browse](https://github.com/anomalyco/browse), a separate free program with a browser extension. It runs the program's `browse` command on the computer where Paseo runs, so the browser must be open on that same computer. OpenCode Browse can also add its own tools to your agents without this plugin. The plugin adds a switch for each agent, a permission for each site and the closing of tabs.

The plugin is made independently of Google, OpenCode and Anomaly.

## Setup

1. Install OpenCode Browse and its extension on the computer where Paseo runs. The plugin's settings show the command for that computer, link to the extension and tell when a browser is connected. The plugin itself does not download or install anything.
2. Turn on the globe switch next to the message box to give Chrome to an agent, new or running. The settings can also turn it on for new agents in chosen projects or for all new agents.

Requires Paseo 0.21.0 or later. OpenCode Browse runs on Windows, macOS and Linux. Its extension also works in Edge, Brave, Arc, Vivaldi, Opera and Chromium. Agents need a provider that takes tools from plugins, such as Claude Code, Codex or OpenCode. "Enable tools" in Paseo's settings, under "Tools & prompts", has to stay on.

## Sites

An agent asks before it opens a new site. The question appears in its chat, and you can allow the site for this agent, always allow it, or refuse. In the settings you can limit agents to a list of sites instead, or let them open any site without asking. An allowed site includes its subdomains. An address on your own computer or network opens only with your permission or when you have listed it, even if any site is allowed. The plugin tells such an address by how it is written and does not look up where a website's name leads.

## What agents can do

- Open pages in background tabs, read their text or structure, scroll and take screenshots.
- Click, type, pick options, press keys and answer message boxes. You can turn this off so that agents only read.
- Hand a tab to you for a step that is yours, such as signing in, a one-time code or a payment. The tab shows the agent's message and a button to continue.
- Wait for a captcha solver extension in Chrome to solve a human check, then read the page again; the tab is handed to you only if the check does not go away.

An agent works only in the tabs it has opened. It gets no tools for running scripts, reading cookies or uploading files. Its tabs close when it is closed or archived, when you turn Chrome off for it and when the plugin stops, or after every answer if you choose so.

## Where data goes

Page text and screenshots go to the agent, and through it to the agent's model provider. The plugin has no server of its own and sends them nowhere else. A question about a site can reach you as a Paseo notification that names the site. Paseo keeps the settings, including the list of allowed sites, on the computer where it runs. Screenshots stay in a temporary folder there until the agent closes.

## Limits and risks

- On an allowed site an agent sees what you see. With clicking on, it can act in your name, and a click can start a download.
- Web pages can contain text written to mislead an agent. The plugin marks page text as untrusted and tells agents not to follow instructions in it, but no model resists every attempt.
- The limits cover the tools of this plugin. An agent that runs commands on the computer can start `browse` itself, and it may have other tools for browsers. Give Chrome only to agents you trust with your accounts.
- The list of sites covers the pages an agent opens, not the frames inside them or the requests they make.
- A tab that an agent hands to you keeps to the allowed sites too. If signing in there leads through another site, as "Continue with Google" does, sign in in a tab of your own first. Agents' tabs share your sign-ins.
- With some VPN programs, OpenCode Browse cannot hold a tab to the allowed sites, and the plugin's own checks remain. Another site can then load in an agent's tab, but the plugin does not show it to the agent.
- Chrome shows a debugging notice while an agent works in it.
- Some providers ask for approval of each new tool as well. Codex does so in its default mode.

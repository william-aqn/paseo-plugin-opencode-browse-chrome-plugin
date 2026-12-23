import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ChromeSwitch } from "./client/chrome-switch.tsx";
import { messages } from "./client/messages.ts";
import { ChromeSettings } from "./client/settings-screen.tsx";
import { SiteRequests } from "./client/site-requests.tsx";

export default function contribute(client: PluginClientContext) {
  client.addSettingsScreen({ id: "chrome", title: messages.message("title"), icon: "Globe", Component: ChromeSettings });
  client.addComposerItem({ id: "chrome", Component: ChromeSwitch });
  client.addChatFooterItem({ id: "site-requests", Component: SiteRequests });
  return () => {};
}

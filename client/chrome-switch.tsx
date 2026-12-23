import { useComposer, useRpc, useSettings, useTranslation } from "@getpaseo/plugin/client";
import { Toggle, useToast } from "@getpaseo/plugin/client/ui";
import { applySwitches } from "../shared/contracts.ts";
import { AGENT_KEY, settings } from "../shared/settings.ts";
import { messages } from "./messages.ts";

/** Turns the browser on or off for the agent of this message box, also before the agent exists. */
export function ChromeSwitch() {
  const { t } = useTranslation(messages);
  const composer = useComposer();
  const saved = useSettings(settings);
  const apply = useRpc(applySwitches);
  const toast = useToast();
  const own = composer.agent.metadata[AGENT_KEY];
  // The settings preset new agents only. Which project a new agent is for is not known here.
  const preset = composer.context !== "agent" && saved.status === "ready" ? saved.values.agents : "chosen";

  async function change(value: boolean) {
    try {
      await composer.setMetadata({ [AGENT_KEY]: value });
      if (composer.context !== "agent") return;
      const { later } = await apply({});
      if (value && later) toast.show(t("switch.later"));
    } catch (error) {
      toast.error(t("switch.failed", { error: error instanceof Error ? error.message : String(error) }));
    }
  }

  return (
    <Toggle
      title={t(own === undefined && preset === "projects" ? "switch.byProject" : "switch.title")}
      icon="Globe"
      value={own === undefined ? preset === "all" : own === true}
      onValueChange={({ value }) => change(value)}
    />
  );
}

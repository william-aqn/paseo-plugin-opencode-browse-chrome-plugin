import { type PluginChatFooterItemProps, useRpc, useSettings, useSubscription, useTranslation } from "@getpaseo/plugin/client";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { answerSiteRequest, type SiteRequest, siteRequests } from "../shared/contracts.ts";
import { settings } from "../shared/settings.ts";
import { messages } from "./messages.ts";

/** The questions of an agent about sites it wants to open, at the end of its chat. */
export function SiteRequests({ agentId, theme, layout }: PluginChatFooterItemProps) {
  const [requests, setRequests] = useState<SiteRequest[]>([]);
  useSubscription(siteRequests, { agentId }, setRequests);
  return requests.map((request) => <Card key={request.id} request={request} theme={theme} layout={layout} />);
}

function Card({ request: { id, site, url }, theme, layout }: { request: SiteRequest } & Pick<PluginChatFooterItemProps, "theme" | "layout">) {
  const { t } = useTranslation(messages);
  const saved = useSettings(settings);
  const send = useRpc(answerSiteRequest);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { colors, fontSize } = theme;
  const muted = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 13 };

  async function answer(allow: boolean, always = false) {
    setBusy(true);
    setError(undefined);
    try {
      if (always && saved.status === "ready" && !saved.values.allowed.includes(site)) {
        const allowed = [...saved.values.allowed, site];
        if (!(await saved.save({ ...saved.values, allowed }, saved.revision))) return;
      }
      await send({ id, allow });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  const button = (label: string, onPress: () => void, primary = false) => (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={onPress}
      style={{
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: primary ? colors.accent : colors.border,
        backgroundColor: primary ? colors.accent : colors.surface0,
        opacity: busy ? 0.5 : 1,
      }}
    >
      <Text style={{ color: primary ? colors.accentForeground : colors.foreground, fontSize: fontSize?.sm ?? 13 }}>{label}</Text>
    </Pressable>
  );

  const problem = error ?? saved.saveError;
  return (
    <View
      style={{
        marginTop: 8,
        marginHorizontal: 8,
        padding: 12,
        gap: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.surface1,
      }}
    >
      <Text style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14, fontWeight: "600" }}>
        {t("request.question", { site })}
      </Text>
      <Text style={muted}>
        {t("request.explanation")}
        {/:\d+$/.test(site) ? ` ${t("request.local")}` : ""}
      </Text>
      <Text style={muted} numberOfLines={2}>
        {url}
      </Text>
      <View style={{ flexDirection: layout.compact ? "column" : "row", flexWrap: "wrap", gap: 8 }}>
        {button(t("request.once"), () => void answer(true), true)}
        {button(t("request.always"), () => void answer(true, true))}
        {button(t("request.no"), () => void answer(false))}
      </View>
      {problem ? (
        <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 13 }}>
          {t("request.failed", { error: problem })}
        </Text>
      ) : null}
    </View>
  );
}

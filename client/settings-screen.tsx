import {
  openExternalUrl,
  type PluginSurfaceProps,
  type ProjectRef,
  type SettingsState,
  useProject,
  useProjects,
  useRpc,
  useSettings,
  useTranslation,
} from "@getpaseo/plugin/client";
import {
  copyText,
  Icon,
  SettingsAction,
  SettingsCard,
  SettingsInput,
  type SettingsInputHandle,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
  useToast,
} from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Text, View } from "react-native";
import { type Connection, checkConnection } from "../shared/contracts.ts";
import { MAX_SITES, type Settings, settings, siteFrom } from "../shared/settings.ts";
import { messages } from "./messages.ts";

const UNIX_INSTALL = "curl -fsSL https://opencode.ai/browse/install | bash -s -- --agent none";
const INSTALL: Record<Connection["system"], string> = {
  linux: UNIX_INSTALL,
  macos: UNIX_INSTALL,
  windows: "& ([scriptblock]::Create((irm https://opencode.ai/browse/install.ps1))) --agent none",
};
const STORE = "https://chromewebstore.google.com/detail/mfnicocicmmlkpjnaffgihfjhdgjkdjg";

type Theme = PluginSurfaceProps["theme"];
type SavedSettings = Extract<SettingsState<typeof settings.schema>, { status: "ready" }>;
type Change = (values: Partial<Settings>) => Promise<boolean>;

export function ChromeSettings({ theme, host }: PluginSurfaceProps) {
  const { t } = useTranslation(messages);
  const saved = useSettings(settings);
  const text = { color: theme.colors.foreground, fontSize: theme.fontSize?.base ?? 14 };
  const problem = saved.status === "ready" ? saved.saveError : saved.status === "loading" ? null : saved.error;
  return (
    <>
      <ConnectionSection theme={theme} host={host} />
      {saved.status === "loading" ? <Text style={text}>{t("settings.loading")}</Text> : null}
      {saved.status === "ready" ? <Preferences saved={saved} hostId={host.id} /> : null}
      {problem ? (
        <SettingsCard>
          <SettingsAction
            label={saved.status === "ready" ? problem : t("settings.damaged", { error: problem })}
            actionLabel={saved.status === "invalid" ? t("settings.reset") : t("settings.reload")}
            onPress={() => void (saved.status === "invalid" ? saved.reset() : saved.reload())}
          />
        </SettingsCard>
      ) : null}
      <SettingsSection title={t("risks.title")}>
        <SettingsCard>
          <SettingsRow label={t("risks.accounts")} />
          <SettingsRow label={t("risks.pages")} />
          <SettingsRow label={t("risks.bypass")} />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

function ConnectionSection({ theme, host }: Pick<PluginSurfaceProps, "theme" | "host">) {
  const { t } = useTranslation(messages);
  const check = useRpc(checkConnection);
  const { data, error } = useQuery({
    queryKey: ["connection"],
    queryFn: () => check({}),
    refetchInterval: ({ state }) => (state.data?.state === "connected" ? 15_000 : 3_000),
  });
  if (!data) {
    return (
      <SettingsSection title={t("connection.title")}>
        <SettingsCard>
          <SettingsRow label={error ? t("connection.failed") : t("connection.checking")} error={error?.message} />
        </SettingsCard>
      </SettingsSection>
    );
  }
  const { state, version, browsers, detail, otherAgents } = data;
  const connected = state === "connected";
  return (
    <>
      <SettingsSection title={t("connection.title")}>
        <SettingsCard>
          <SettingsRow
            label={connected ? t("connection.connected", { browsers: browsers.join(", ") }) : t(`connection.${state}`)}
            hint={version && t("connection.version", { version, host: host.label })}
          >
            <Icon
              name={connected ? "CircleCheck" : "CircleAlert"}
              color={connected ? theme.colors.statusSuccess : theme.colors.statusWarning}
              size={18}
            />
          </SettingsRow>
          {detail && !connected ? <SettingsRow label={t("connection.detail")} hint={detail} /> : null}
          {otherAgents.length ? (
            <SettingsRow
              label={t("connection.otherAgents", { agents: otherAgents.join(", ") })}
              hint={t("connection.otherAgentsHint")}
            />
          ) : null}
        </SettingsCard>
      </SettingsSection>
      {state === "missing" || state === "disconnected" ? (
        <SetupSection theme={theme} system={data.system} hostLabel={host.label} />
      ) : null}
    </>
  );
}

function SetupSection({ theme, system, hostLabel }: { theme: Theme; system: Connection["system"]; hostLabel: string }) {
  const { t } = useTranslation(messages);
  const toast = useToast();
  const command = INSTALL[system];
  const copy = () =>
    copyText(command).then(
      () => toast.show(t("setup.copied"), { variant: "success" }),
      (error: Error) => toast.error(error.message),
    );
  return (
    <SettingsSection title={t("setup.title", { host: hostLabel })}>
      <SettingsCard>
        <SettingsAction
          label={t(system === "windows" ? "setup.installInPowerShell" : "setup.installInTerminal")}
          hint={t("setup.installHint")}
          actionLabel={t("setup.copy")}
          onPress={() => void copy()}
        />
        <View style={{ paddingHorizontal: 16, paddingVertical: 12, backgroundColor: theme.colors.surface2 }}>
          <Text
            selectable
            style={{ color: theme.colors.foreground, fontFamily: "monospace", fontSize: theme.fontSize?.code ?? 12 }}
          >
            {command}
          </Text>
        </View>
        <SettingsAction
          label={t("setup.extension")}
          hint={t("setup.extensionHint")}
          actionLabel={t("setup.store")}
          onPress={() => void openExternalUrl(STORE).catch((error: Error) => toast.error(error.message))}
        />
        <SettingsRow label={t("setup.done")} hint={t("setup.doneHint")} />
      </SettingsCard>
    </SettingsSection>
  );
}

function Preferences({ saved, hostId }: { saved: SavedSettings; hostId: string }) {
  const { t } = useTranslation(messages);
  const { values, saving } = saved;
  const change: Change = (patch) => saved.save({ ...values, ...patch }, saved.revision);
  return (
    <>
      <SettingsSection title={t("agents.title")}>
        <SettingsCard>
          <SettingsSelect
            label={t("agents.who")}
            hint={t("agents.whoHint")}
            value={values.agents}
            options={[
              { value: "chosen", label: t("agents.chosen") },
              { value: "projects", label: t("agents.projects") },
              { value: "all", label: t("agents.all") },
            ]}
            disabled={saving}
            onValueChange={(agents) => void change({ agents })}
          />
        </SettingsCard>
        {values.agents === "projects" ? <Projects values={values} change={change} saving={saving} hostId={hostId} /> : null}
      </SettingsSection>

      <SettingsSection title={t("sites.title")}>
        <SettingsCard>
          <SettingsSelect
            label={t("sites.which")}
            hint={t(`sites.${values.sites}Hint`)}
            value={values.sites}
            options={[
              { value: "ask", label: t("sites.ask") },
              { value: "listed", label: t("sites.listed") },
              { value: "any", label: t("sites.any") },
            ]}
            disabled={saving}
            onValueChange={(sites) => void change({ sites })}
          />
          {values.allowed.map((site) => (
            <SettingsAction
              key={site}
              label={site}
              actionLabel={t("sites.remove")}
              disabled={saving}
              onPress={() => void change({ allowed: values.allowed.filter((item) => item !== site) })}
            />
          ))}
        </SettingsCard>
        <AddSite allowed={values.allowed} change={change} saving={saving} />
      </SettingsSection>

      <SettingsSection title={t("limits.title")}>
        <SettingsCard>
          <SettingsSwitch
            label={t("limits.actions")}
            hint={t("limits.actionsHint")}
            value={values.actions}
            disabled={saving}
            onValueChange={(actions) => void change({ actions })}
          />
          <SettingsSelect
            label={t("limits.closeTabs")}
            hint={t("limits.closeHint")}
            value={values.closeTabs}
            options={[
              { value: "agent", label: t("limits.closeWithAgent") },
              { value: "answer", label: t("limits.closeAfterAnswer") },
            ]}
            disabled={saving}
            onValueChange={(closeTabs) => void change({ closeTabs })}
          />
        </SettingsCard>
      </SettingsSection>
    </>
  );
}

interface EditorProps {
  change: Change;
  saving: boolean;
}

function Projects({ values, change, saving, hostId }: EditorProps & { values: Settings; hostId: string }) {
  const { t } = useTranslation(messages);
  const refs = useProjects().filter((ref) => ref.hostId === hostId);
  return (
    <SettingsCard>
      {refs.length ? null : <SettingsRow label={t("agents.noProjects")} />}
      {refs.map((ref) => (
        <ProjectSwitch
          key={ref.key}
          projectRef={ref}
          value={values.projects.includes(ref.id)}
          disabled={saving}
          onValueChange={(on) => {
            const others = values.projects.filter((id) => id !== ref.id);
            void change({ projects: on ? [...others, ref.id] : others });
          }}
        />
      ))}
    </SettingsCard>
  );
}

function ProjectSwitch({
  projectRef,
  ...props
}: {
  projectRef: ProjectRef;
  value: boolean;
  disabled: boolean;
  onValueChange(on: boolean): void;
}) {
  const project = useProject(projectRef);
  return <SettingsSwitch label={project?.displayName ?? projectRef.id} hint={project?.rootPath} {...props} />;
}

function AddSite({ allowed, change, saving }: EditorProps & { allowed: string[] }) {
  const { t } = useTranslation(messages);
  const input = useRef<SettingsInputHandle>(null);
  const [text, setText] = useState("");
  const site = siteFrom(text);
  const full = allowed.length >= MAX_SITES;
  async function add(name: string) {
    if (!allowed.includes(name) && !(await change({ allowed: [...allowed, name] }))) return;
    input.current?.replaceText("");
    setText("");
  }
  return (
    <SettingsCard>
      <SettingsInput
        ref={input}
        label={t("sites.add")}
        hint={t("sites.addHint")}
        error={full ? t("sites.full", { count: MAX_SITES }) : undefined}
        placeholder="example.com"
        disabled={full}
        onChangeText={setText}
      />
      {text.trim() ? (
        <SettingsAction
          label={site ?? t("sites.invalid")}
          actionLabel={t("sites.addButton")}
          disabled={!site || full || saving}
          onPress={() => void (site && add(site))}
        />
      ) : null}
    </SettingsCard>
  );
}

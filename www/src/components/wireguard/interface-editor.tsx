import { useQuery } from "@tanstack/react-query"
import {
  networkMembersOptions,
  useInterfaceRuntime,
} from "@/lib/query/wireguard"
import { agentNameOptions, agentDetailOptions } from "@/lib/query/agent"
import { getAgentConnectionStatus } from "@/lib/agent-connection"
import { ApiError } from "@/lib/api/request"
import {
  wireGuardAccessIssue,
  type WireGuardSetupKind,
} from "@/lib/wireguard-setup"
import { InterfaceSetupForm } from "./interface-setup-form"
import {
  InterfaceConflicts,
  WireGuardRequestError,
} from "./interface-diagnostics"
import {
  interfaceConfigurationConflicts,
  unusedInterfaceSettings,
  interfaceEndpointMismatch,
} from "@/lib/wireguard-diagnostics"
import { parseAddress, formatAddress } from "@/lib/address"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Endpoint, WireGuardConfig } from "@/lib/pb/types_wg"
import { $session } from "@/lib/api/session"
import {
  followUdpPort,
  parseEndpoint,
  interfaceRecreateChanges,
  interfaceRecreateRows,
} from "@/lib/wireguard-configuration"
import type { DraftBaselineRules } from "@/lib/draft-baseline"
import { useDraftBaseline } from "@/hooks/use-draft-baseline"
import { useMountedRef } from "@/hooks/use-mounted-ref"
import { notifyFailure } from "@/lib/notify"
import { memberName } from "@/lib/wireguard-connections"
import { ConfigurationLayout } from "@/components/base/configuration-layout"
import { ConfigurationChangeDialog } from "@/components/base/configuration-change-dialog"
import { FormInput } from "@/components/base/form-input"
import { RequestError } from "@/components/base/request-error"
import { PageActions } from "@/components/base/page-layout"
import { TagPicker } from "@/components/base/tag-picker"
import { UnsavedChangesGuard } from "@/components/base/unsaved-changes-guard"
import { AgentCombobox } from "@/components/agent/agent-combobox"
import {
  Field,
  FieldLabel,
  FieldContent,
  FieldDescription,
} from "@/components/ui/field"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Button } from "@/components/ui/button"
import { WGSelect, InterfacePicker } from "./controls"

type InterfaceDraft = {
  config: WireGuardConfig
  dnsText: string
  routesText: string
  endpointText: string
}

const interfaceRules: DraftBaselineRules<WireGuardConfig, InterfaceDraft> = {
  readDraft: (config) => ({
    config: WireGuardConfig.clone(followUdpPort(config)),
    dnsText: config.dnsServers.join(", "),
    routesText: config.advertisedRoutes.join("\n"),
    endpointText: "",
  }),
  isSameSaved: (a, b) => WireGuardConfig.equals(a, b),
  isSameDraft: (a, b) =>
    WireGuardConfig.equals(a.config, b.config) &&
    a.dnsText === b.dnsText &&
    a.routesText === b.routesText &&
    a.endpointText === b.endpointText,
}

export function InterfaceEditor({
  networkId,
  networkUuid,
  saved,
  initialAgentId,
  entryRequired = false,
  active = true,
  guard = true,
  pending,
  onSubmit,
  onDirtyChange,
  startGuided = false,
  initialKind = "mobile",
  setupReturnTo = "/wireguard",
  onReadyChange,
}: {
  startGuided?: boolean
  initialKind?: WireGuardSetupKind
  setupReturnTo?: string
  onReadyChange?: (ready: boolean) => void
  networkId: number
  networkUuid: string
  saved?: WireGuardConfig
  initialAgentId?: string
  entryRequired?: boolean
  active?: boolean
  guard?: boolean
  pending: boolean
  onSubmit(config: WireGuardConfig): Promise<WireGuardConfig | undefined>
  onDirtyChange?: (dirty: boolean) => void
}) {
  const { t } = useTranslation()
  const [createDefaults] = useState(() =>
    WireGuardConfig.create({
      networkId,
      networkUuid,
      agentId: initialAgentId,
      memberKind:
        startGuided && ["mobile", "computer"].includes(initialKind)
          ? "external"
          : "managed",
      backendType: "embedded",
      interfaceName: "wg0",
      listenPort: 51820,
      interfaceMtu: 1420,
      advertisedRoutesMasquerade: true,
    })
  )
  const edit = useDraftBaseline({
    saved: saved ?? createDefaults,
    pending,
    rules: interfaceRules,
  })
  useEffect(() => onDirtyChange?.(edit.dirty), [edit.dirty, onDirtyChange])
  const { config: draft, dnsText, routesText, endpointText } = edit.draft
  const [invalid, setInvalid] = useState("")
  const [guided, setGuided] = useState(startGuided)
  const [kind, setKind] = useState(initialKind)
  const [step, setStep] = useState(0)
  const [uncertain, setUncertain] = useState(false)
  const [failure, setFailure] = useState<unknown>()
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const mounted = useMountedRef()
  const [confirm, setConfirm] = useState<WireGuardConfig>()
  const [keyMode, setKeyMode] = useState(
    saved?.publicKey && !saved?.panelManagedKey ? "supplied" : "generated"
  )
  const external = draft.memberKind === "external"
  const agent = useQuery({
    ...agentNameOptions(draft.agentId),
    enabled: !saved && !external && !!draft.agentId,
  })
  const beforeNode = useQuery({
    ...agentNameOptions(edit.baseline.agentId),
    enabled: !!confirm && !!edit.baseline.agentId,
  })
  const afterNode = useQuery({
    ...agentNameOptions(confirm?.agentId ?? ""),
    enabled: !!confirm?.agentId,
  })
  const nodeName = (agentId: string) =>
    [beforeNode.data, afterNode.data].find((node) => node?.agentId === agentId)
      ?.name ?? agentId
  const members = useQuery({
    ...networkMembersOptions(networkUuid),
    enabled: active && (external || guided) && !!networkUuid,
    refetchInterval: active && guided ? 5000 : false,
  })
  const selectedAccess = members.data?.find(
    (member) => member.id === draft.accessPointWgId
  )
  const accessRuntime = useInterfaceRuntime(
    selectedAccess,
    guided && external && !!selectedAccess,
    true
  )
  const accessIssue = members.error
    ? "wgSetup.entryCheckFailed"
    : wireGuardAccessIssue(
        selectedAccess,
        accessRuntime.connection,
        accessRuntime.runtime.data,
        !!accessRuntime.agentError || !!accessRuntime.runtime.error
      )
  const selectedAgent = useQuery({
    ...agentDetailOptions(draft.agentId),
    enabled: guided && !external && !!draft.agentId,
  })
  const nodeMembers = useQuery({
    ...networkMembersOptions(undefined, draft.agentId),
    enabled: active && !external && !!draft.agentId,
    refetchInterval: active && !external && draft.agentId ? 5000 : false,
  })
  const localConflicts = nodeMembers.isError
    ? []
    : interfaceConfigurationConflicts(draft, nodeMembers.data ?? [])
  const serverConflicts =
    failure instanceof ApiError && failure.diagnostic?.agentId === draft.agentId
      ? failure.diagnostic.conflicts
      : []
  const conflicts = localConflicts.length ? localConflicts : serverConflicts
  const suggestion =
    nodeMembers.data && !nodeMembers.isError
      ? unusedInterfaceSettings(draft, nodeMembers.data)
      : undefined
  const mismatch =
    !saved && !external
      ? interfaceEndpointMismatch(draft, endpointText)
      : undefined
  const guidedIssue = external
    ? accessIssue
    : getAgentConnectionStatus(
          selectedAgent.error ? undefined : selectedAgent.data?.agent
        ).tone === "success"
      ? undefined
      : "wgSetup.agentOffline"
  const ready =
    !uncertain &&
    !localConflicts.length &&
    (!guided || (step === 2 && !guidedIssue))
  useEffect(() => onReadyChange?.(ready), [ready, onReadyChange])
  function resetFeedback() {
    setInvalid("")
    setFailure(undefined)
  }
  const patch = (patch: Partial<WireGuardConfig>) => {
    edit.setDraft({ ...edit.draft, config: { ...draft, ...patch } })
    resetFeedback()
  }
  const accessPoints = (members.data ?? []).filter(
    (member) =>
      member.memberKind !== "external" &&
      member.id !== draft.id &&
      member.advertisedEndpoints.some(
        (endpoint) => endpoint.type === "udp" || !endpoint.type
      )
  )
  async function save(payload: WireGuardConfig) {
    setFailure(undefined)
    try {
      const updated = await onSubmit(payload)
      if (updated) {
        edit.commit(updated)
        setConfirm(undefined)
      }
    } catch (error) {
      if (
        !saved &&
        error instanceof ApiError &&
        (error.kind === "network" || error.kind === "decode")
      )
        setUncertain(true)
      if (mounted.current) setFailure(error)
      else notifyFailure(error, t)
    }
  }
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || edit.stale || uncertain || (guided && step < 2)) return
    resetFeedback()
    let payload: WireGuardConfig
    try {
      payload = prepare()
    } catch (error) {
      setInvalid(error instanceof Error ? error.message : "wg.invalidInterface")
      return
    }
    if (
      saved &&
      !external &&
      interfaceRecreateChanges(edit.baseline, payload).length
    ) {
      setConfirm(payload)
      return
    }
    await save(payload)
  }
  function prepare() {
    if (localConflicts.length) throw new Error("wgErrors.fixConflicts")
    if (guided && guidedIssue) throw new Error(guidedIssue)
    const payload = WireGuardConfig.clone(draft)
    // 不回传旧版服务器可能携带的私钥，轮换有独立的操作入口。
    payload.privateKey = ""
    if (!payload.displayName.trim() && external)
      throw new Error("wgErrors.nameRequired")
    if (Array.from(payload.displayName.trim()).length > 255)
      throw new Error("wgErrors.nameTooLong")
    if (
      !external &&
      (!Number.isInteger(payload.listenPort) ||
        payload.listenPort < 1 ||
        payload.listenPort > 65535)
    )
      throw new Error("wgErrors.invalidUDP")
    if (
      !external &&
      (!Number.isInteger(payload.wsListenPort) ||
        payload.wsListenPort < 0 ||
        payload.wsListenPort > 65535)
    )
      throw new Error("wgErrors.invalidWS")
    payload.dnsServers = lines(dnsText)
    payload.advertisedRoutes = lines(routesText)
    if (!saved && !external) {
      try {
        if (
          ((entryRequired && !guided) || (guided && kind === "entry")) &&
          !endpointText.trim()
        )
          throw new Error("connectionGuide.endpointRequired")
        if (endpointText.trim()) {
          const endpoint = parseEndpoint(
            endpointText.trim(),
            0,
            payload.agentId
          )
          if (payload.backendType === "kernel" && endpoint.type !== "udp")
            throw new Error("wg.kernelUdpOnly")
          payload.advertisedEndpoints = [Endpoint.create(endpoint)]
        }
      } catch (error) {
        throw new Error(
          guided && kind === "entry"
            ? "wgSetup.hostInvalid"
            : error instanceof Error
              ? error.message
              : "wg.invalidEndpoint",
          { cause: error }
        )
      }
    }
    if (external) {
      payload.agentId = ""
      payload.interfaceName = ""
      payload.listenPort = 0
      payload.wsListenPort = 0
      payload.backendType = ""
      if (!saved && keyMode === "generated") payload.publicKey = ""
    } else {
      payload.accessPointWgId = 0
      payload.accessPointUuid = ""
    }
    if (!external && !payload.displayName)
      payload.displayName = `${agent.data?.name ?? payload.agentId} · ${payload.interfaceName}`
    if (
      external
        ? !payload.displayName.trim() ||
          !payload.accessPointWgId ||
          (keyMode === "supplied" && !payload.publicKey)
        : !payload.agentId ||
          !payload.interfaceName ||
          !Number.isInteger(payload.listenPort) ||
          payload.listenPort < 1 ||
          payload.listenPort > 65535
    ) {
      throw new Error(guided ? "wgSetup.detailsInvalid" : "wg.invalidInterface")
    }
    return payload
  }
  const lines = (value: string) =>
    value
      .split(/[\n,]+/)
      .map((line) => line.trim())
      .filter(Boolean)
  function focusConflictField() {
    if (guided) setStep(1)
    else setAdvancedOpen(true)
    const name =
      conflicts.length &&
      conflicts.every((conflict) => conflict.field === "interfaceName")
    const id = guided
      ? name
        ? "wg-setup-interface"
        : "wg-setup-port"
      : name
        ? "wg-name"
        : conflicts.some((conflict) => conflict.field === "listenPort")
          ? "wg-listenPort"
          : "wg-wsListenPort"
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const input = document.getElementById(id)
        input?.scrollIntoView({ block: "center", behavior: "smooth" })
        input?.focus()
      })
    )
  }
  function applySuggestion() {
    if (!suggestion?.port) return
    const udp = conflicts.some((conflict) => conflict.field === "listenPort")
    const ws = conflicts.some((conflict) => conflict.field === "wsListenPort")
    const next = {
      ...draft,
      ...(udp ? { listenPort: suggestion.port } : {}),
      ...(ws
        ? { wsListenPort: !draft.wsListenPort && udp ? 0 : suggestion.port }
        : {}),
      ...(!saved &&
      conflicts.some((conflict) => conflict.field === "interfaceName")
        ? { interfaceName: suggestion.interfaceName }
        : {}),
    }
    let nextEndpoint = endpointText
    if (nextEndpoint) {
      const address = parseAddress(nextEndpoint)
      if (
        address.scheme === "udp" &&
        Number(address.port) === draft.listenPort &&
        udp
      )
        nextEndpoint = formatAddress({
          ...address,
          port: String(suggestion.port),
        })
    }
    edit.setDraft({ ...edit.draft, config: next, endpointText: nextEndpoint })
    resetFeedback()
    if (!guided) setAdvancedOpen(true)
  }
  function matchEndpointPort() {
    if (!mismatch) return
    patch(
      mismatch.protocol === "UDP"
        ? { listenPort: mismatch.port }
        : { wsListenPort: mismatch.port }
    )
    if (!guided) setAdvancedOpen(true)
  }
  return (
    <form
      id="interface-editor"
      className="flex min-w-0 flex-col gap-4"
      onSubmit={(event) => void submit(event)}
    >
      <UnsavedChangesGuard
        dirty={edit.dirty}
        enabled={guard && !!$session.get().user}
      />
      {edit.stale && (
        <p role="status" className="text-ui color-warning">
          {t("edit.savedChanged")}
        </p>
      )}
      {invalid && (
        <p role="alert" className="text-ui wrap-anywhere color-destructive">
          {t(invalid, { defaultValue: invalid })}
        </p>
      )}
      {failure !== undefined && !confirm && (
        <WireGuardRequestError error={failure} />
      )}
      {!!conflicts.length && (
        <InterfaceConflicts
          conflicts={conflicts}
          nodeName={
            selectedAgent.data?.agent?.name || agent.data?.name || draft.agentId
          }
          suggestion={suggestion}
          onEdit={focusConflictField}
          onSuggest={
            suggestion &&
            (!saved || conflicts.some((conflict) => conflict.port))
              ? applySuggestion
              : undefined
          }
        />
      )}
      {mismatch && (
        <div
          role="status"
          className="flex min-w-0 flex-col gap-3 rounded-lg border border-warning/40 bg-warning/5 p-3 text-ui"
        >
          <p>
            {t("wgErrors.endpointMismatch", {
              port: mismatch.port,
              listener: mismatch.listener,
              protocol: mismatch.protocol,
            })}
          </p>
          <p className="color-muted">{t("wgErrors.endpointMismatchHelp")}</p>
          <Button
            type="button"
            variant="outline"
            className="self-start"
            onClick={matchEndpointPort}
          >
            {t("wgErrors.matchEndpoint", { port: mismatch.port })}
          </Button>
        </div>
      )}
      {!!nodeMembers.error && (
        <div className="flex flex-col gap-2">
          <p className="text-ui color-warning">
            {t("wgErrors.precheckFailed")}
          </p>
          <RequestError
            error={nodeMembers.error}
            onRetry={() => void nodeMembers.refetch()}
          />
        </div>
      )}
      {uncertain && (
        <p role="alert" className="text-ui color-warning">
          {t("wgSetup.uncertain")}
        </p>
      )}
      {!saved && (
        <ToggleGroup
          aria-label={t("setup.mode")}
          value={[guided ? "guided" : "advanced"]}
          onValueChange={([mode]) => {
            if (mode) {
              setGuided(mode === "guided")
              if (mode === "guided") {
                setKind(
                  external
                    ? kind === "computer"
                      ? "computer"
                      : "mobile"
                    : kind === "entry"
                      ? "entry"
                      : "managed"
                )
                setStep(0)
              }
              resetFeedback()
            }
          }}
        >
          <ToggleGroupItem
            value="guided"
            disabled={pending || uncertain || keyMode !== "generated"}
          >
            {t("setup.guided")}
          </ToggleGroupItem>
          <ToggleGroupItem value="advanced" disabled={pending || uncertain}>
            {t("setup.advanced")}
          </ToggleGroupItem>
        </ToggleGroup>
      )}
      {external && members.error && (
        <RequestError
          error={members.error}
          onRetry={() => void members.refetch()}
        />
      )}
      {guided ? (
        <InterfaceSetupForm
          config={draft}
          kind={kind}
          step={step}
          members={accessPoints}
          endpointText={endpointText}
          pending={pending || uncertain}
          conflicts={conflicts}
          returnTo={setupReturnTo}
          onChange={patch}
          onEndpointChange={(text, port) => {
            edit.setDraft({
              ...edit.draft,
              endpointText: text,
              config: {
                ...draft,
                ...(port !== undefined ? { listenPort: port } : {}),
              },
            })
            resetFeedback()
          }}
          onKindChange={(next) => {
            setKind(next)
            patch({
              memberKind: ["mobile", "computer"].includes(next)
                ? "external"
                : "managed",
              ...(next === "entry"
                ? { backendType: "embedded", useGvisorNet: false }
                : {}),
            })
          }}
          onPrevious={() => {
            setStep(step - 1)
            resetFeedback()
          }}
          onNext={() => {
            resetFeedback()
            if (step === 0) {
              setStep(1)
              return
            }
            try {
              prepare()
              setStep(2)
            } catch (error) {
              setInvalid(
                error instanceof Error ? error.message : "wg.invalidInterface"
              )
            }
          }}
        />
      ) : (
        <>
          <ConfigurationLayout title={t("common.basicInformation")}>
            <div className="grid min-w-0 items-start gap-3 md:grid-cols-2">
              {!saved && (
                <WGSelect
                  label={t("wg.type")}
                  value={draft.memberKind}
                  disabled={pending}
                  items={["managed", "external"].map((value) => ({
                    value,
                    label: t(
                      value === "managed" ? "wg.managed" : "wg.external"
                    ),
                  }))}
                  onChange={(memberKind) =>
                    patch({
                      memberKind,
                      agentId: "",
                      accessPointWgId: 0,
                      accessPointUuid: "",
                    })
                  }
                />
              )}
              {external ? (
                <>
                  <FormInput
                    id="wg-display-name"
                    label={t("wg.displayName")}
                    required
                    value={draft.displayName}
                    disabled={pending}
                    onChange={(event) =>
                      patch({ displayName: event.target.value })
                    }
                  />
                  <InterfacePicker
                    label={t("wg.accessPoint")}
                    value={draft.accessPointWgId}
                    members={accessPoints}
                    disabled={pending || members.isPending}
                    onChange={(accessPointWgId) =>
                      patch({
                        accessPointWgId,
                        accessPointUuid:
                          accessPoints.find(
                            (member) => member.id === accessPointWgId
                          )?.uuid ?? "",
                      })
                    }
                  />
                </>
              ) : (
                <>
                  <AgentCombobox
                    value={draft.agentId}
                    disabled={pending}
                    onChange={(agentId) => patch({ agentId })}
                  />
                  <FormInput
                    id="wg-name"
                    label={t("wg.interfaceName")}
                    value={draft.interfaceName}
                    readOnly={!!saved}
                    error={
                      conflicts.some(
                        (conflict) => conflict.field === "interfaceName"
                      )
                        ? t("wgErrors.nameConflict")
                        : undefined
                    }
                    required
                    disabled={pending}
                    onChange={(event) =>
                      patch({ interfaceName: event.target.value })
                    }
                  />
                </>
              )}
              {!external && (
                <FormInput
                  id="wg-display-name"
                  label={t("wg.displayName")}
                  value={draft.displayName}
                  disabled={pending}
                  onChange={(event) =>
                    patch({ displayName: event.target.value })
                  }
                />
              )}
              <FormInput
                id="wg-address"
                label={t("wg.localAddress")}
                value={draft.localAddress}
                readOnly={!!saved}
                description={t("wg.autoAddress")}
                disabled={pending}
                onChange={(event) =>
                  patch({ localAddress: event.target.value })
                }
              />
              <TagPicker
                label={t("wg.tags")}
                value={draft.tags}
                disabled={pending}
                onChange={(tags) => patch({ tags })}
              />
            </div>
          </ConfigurationLayout>
          {external ? (
            <ConfigurationLayout title={t("wg.keyMode")}>
              <WGSelect
                label={t("wg.keyMode")}
                value={keyMode}
                disabled={pending || !!saved}
                items={[
                  { value: "generated", label: t("wg.generatedKey") },
                  { value: "supplied", label: t("wg.suppliedKey") },
                ]}
                onChange={(value) => setKeyMode(String(value))}
              />
              {keyMode === "supplied" && (
                <FormInput
                  id="wg-public-key"
                  label={t("wg.publicKey")}
                  required
                  value={draft.publicKey}
                  readOnly={!!saved}
                  description={saved ? t("wg.savedPublicKey") : undefined}
                  disabled={pending}
                  onChange={(event) => patch({ publicKey: event.target.value })}
                />
              )}
            </ConfigurationLayout>
          ) : (
            <ConfigurationLayout
              title={t("wg.advanced")}
              open={advancedOpen}
              onOpenChange={setAdvancedOpen}
            >
              <div className="grid min-w-0 items-start gap-3 md:grid-cols-2">
                <WGSelect
                  label={t("wg.backend")}
                  description={t("wg.backendHelp")}
                  value={draft.backendType || "embedded"}
                  disabled={pending}
                  items={[
                    { value: "embedded", label: t("wg.embedded") },
                    { value: "kernel", label: t("wg.kernel") },
                  ]}
                  onChange={(backendType) =>
                    patch({
                      backendType,
                      ...(backendType === "kernel"
                        ? { wsListenPort: 0, useGvisorNet: false }
                        : {}),
                    })
                  }
                />
                {draft.backendType !== "kernel" && (
                  <WGSelect
                    label={t("wg.networkStack")}
                    description={t("wg.gvisorHelp")}
                    value={draft.useGvisorNet ? "gvisor" : "tun"}
                    disabled={pending}
                    items={[
                      { value: "tun", label: t("wg.systemTun") },
                      { value: "gvisor", label: t("wg.gvisor") },
                    ]}
                    onChange={(value) =>
                      patch({ useGvisorNet: value === "gvisor" })
                    }
                  />
                )}
                {(["listenPort", "wsListenPort", "interfaceMtu"] as const)
                  .filter(
                    (field) =>
                      field !== "wsListenPort" || draft.backendType !== "kernel"
                  )
                  .map((field) => (
                    <FormInput
                      key={field}
                      id={`wg-${field}`}
                      label={t(
                        field === "listenPort"
                          ? "wg.listenPort"
                          : field === "wsListenPort"
                            ? "wg.wsListenPort"
                            : "wg.mtu"
                      )}
                      type="number"
                      min={field === "listenPort" ? 1 : 0}
                      max={field === "interfaceMtu" ? 65535 : 65535}
                      step="1"
                      value={
                        field === "wsListenPort" && !draft.wsListenPort
                          ? ""
                          : draft[field]
                      }
                      placeholder={
                        field === "wsListenPort"
                          ? String(draft.listenPort)
                          : undefined
                      }
                      description={
                        field === "wsListenPort" ? t("wg.wsHelp") : undefined
                      }
                      disabled={pending}
                      error={
                        conflicts.some((conflict) => conflict.field === field)
                          ? t("wgErrors.portConflict")
                          : undefined
                      }
                      onChange={(event) =>
                        patch({ [field]: Number(event.target.value) })
                      }
                    />
                  ))}
                <FormInput
                  id="wg-dns"
                  label={t("wg.dns")}
                  description={t("wg.dnsHelp")}
                  value={dnsText}
                  disabled={pending}
                  onChange={(event) =>
                    edit.setDraft({
                      ...edit.draft,
                      dnsText: event.target.value,
                    })
                  }
                />
              </div>
            </ConfigurationLayout>
          )}
          {!saved && !external && (
            <ConfigurationLayout title={t("wg.access")}>
              <FormInput
                id="interface-entry-address"
                label={t("connectionGuide.entryAddress")}
                required={entryRequired}
                value={endpointText}
                placeholder="udp://203.0.113.10:51820"
                description={t("connectionGuide.entryAddressHelp")}
                disabled={pending}
                onChange={(event) => {
                  edit.setDraft({
                    ...edit.draft,
                    endpointText: event.target.value,
                  })
                  resetFeedback()
                }}
              />
            </ConfigurationLayout>
          )}
          <ConfigurationLayout
            title={t("wg.advertisedRoutes")}
            defaultOpen={!!saved?.advertisedRoutes.length}
          >
            <Field>
              <FieldLabel className="sr-only" htmlFor="wg-routes">
                {t("wg.advertisedRoutes")}
              </FieldLabel>
              <Textarea
                id="wg-routes"
                aria-describedby="wg-routes-help"
                className="h-32 text-table"
                value={routesText}
                disabled={pending}
                placeholder="192.0.2.0/24"
                onChange={(event) =>
                  edit.setDraft({
                    ...edit.draft,
                    routesText: event.target.value,
                  })
                }
              />
              <FieldDescription id="wg-routes-help" className="text-ui">
                {t("wg.routesHelp")}
              </FieldDescription>
            </Field>
            <Field orientation="horizontal">
              <Checkbox
                id="wg-masquerade"
                aria-describedby="wg-masquerade-help"
                checked={draft.advertisedRoutesMasquerade}
                disabled={pending}
                onCheckedChange={(advertisedRoutesMasquerade) =>
                  patch({ advertisedRoutesMasquerade })
                }
              />
              <FieldContent>
                <FieldLabel htmlFor="wg-masquerade" className="text-ui">
                  {t("wg.masquerade")}
                </FieldLabel>
                <FieldDescription id="wg-masquerade-help" className="text-ui">
                  {t("wg.masqueradeHelp")}
                </FieldDescription>
              </FieldContent>
            </Field>
          </ConfigurationLayout>
        </>
      )}
      {saved && active && (
        <PageActions>
          <Button
            type="button"
            variant="outline"
            disabled={pending || !edit.dirty}
            onClick={() => {
              edit.revert()
              resetFeedback()
            }}
          >
            {t("worker.revert")}
          </Button>
          <Button
            type="submit"
            form="interface-editor"
            disabled={pending || !edit.dirty || edit.stale}
          >
            {t("wg.apply")}
          </Button>
        </PageActions>
      )}
      <ConfigurationChangeDialog
        open={!!confirm}
        title={t("wg.recreate", { name: memberName(edit.baseline) })}
        description={t("wg.recreateHelp")}
        pending={pending}
        confirmLabel={t("wg.apply")}
        preview={
          confirm && failure !== undefined ? (
            <WireGuardRequestError error={failure} />
          ) : undefined
        }
        changes={
          confirm
            ? interfaceRecreateRows(edit.baseline, confirm, t, nodeName)
            : []
        }
        onOpenChange={(open) => {
          if (!open) {
            setConfirm(undefined)
            setFailure(undefined)
          }
        }}
        onConfirm={() => {
          if (confirm && !pending) void save(confirm)
        }}
      />
    </form>
  )
}

import { useState } from "react"
import { Link } from "react-router"
import { useTranslation } from "react-i18next"
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  SmartphoneIcon,
  LaptopIcon,
  ServerIcon,
  NetworkIcon,
  CheckIcon,
} from "lucide-react"
import type { WireGuardConfig } from "@/lib/pb/types_wg"
import { formatAddress, parseAddress } from "@/lib/address"
import type { WireGuardSetupKind } from "@/lib/wireguard-setup"
import { FormInput } from "@/components/base/form-input"
import { RuntimeGraphField } from "@/components/base/runtime-graph"
import { ConfigurationLayout } from "@/components/base/configuration-layout"
import { AgentCombobox } from "@/components/agent/agent-combobox"
import { Button } from "@/components/ui/button"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { InterfacePicker } from "./controls"
import { AccessPointCheck } from "./access-point-check"
import { memberName } from "@/lib/wireguard-connections"
import type { InterfaceConflict } from "@/lib/wireguard-diagnostics"

const purposes = [
  {
    value: "mobile",
    title: "wgSetup.mobile",
    help: "wgSetup.mobileHelp",
    Icon: SmartphoneIcon,
  },
  {
    value: "computer",
    title: "wgSetup.computer",
    help: "wgSetup.computerHelp",
    Icon: LaptopIcon,
  },
  {
    value: "managed",
    title: "wgSetup.managed",
    help: "wgSetup.managedHelp",
    Icon: NetworkIcon,
  },
  {
    value: "entry",
    title: "wgSetup.entry",
    help: "wgSetup.entryHelp",
    Icon: ServerIcon,
  },
] as const

export function InterfaceSetupForm({
  config,
  kind,
  step,
  members,
  endpointText,
  onEndpointChange,
  onChange,
  onKindChange,
  onNext,
  onPrevious,
  pending,
  returnTo,
  conflicts = [],
}: {
  conflicts?: readonly InterfaceConflict[]
  config: WireGuardConfig
  kind: WireGuardSetupKind
  step: number
  members: readonly WireGuardConfig[]
  endpointText: string
  onEndpointChange(text: string, port?: number): void
  onChange(patch: Partial<WireGuardConfig>): void
  onKindChange(kind: WireGuardSetupKind): void
  onNext(): void
  onPrevious(): void
  pending: boolean
  returnTo: string
}) {
  const { t } = useTranslation()
  const [host, setHost] = useState(() =>
    endpointText ? parseAddress(endpointText).host : ""
  )
  const [interfaceOpen, setInterfaceOpen] = useState(false)
  const hasInterfaceConflict = conflicts.some(
    (conflict) =>
      conflict.field === "interfaceName" ||
      (kind === "managed" && !!conflict.port)
  )
  const [lastConflict, setLastConflict] = useState(false)
  if (hasInterfaceConflict !== lastConflict) {
    setLastConflict(hasInterfaceConflict)
    if (hasInterfaceConflict) setInterfaceOpen(true)
  }
  const external = kind === "mobile" || kind === "computer"
  const accessPoint = members.find(
    (member) => member.id === config.accessPointWgId
  )
  const headings = [
    t("wgSetup.chooseDevice"),
    t("wgSetup.fillDetails"),
    t("wgSetup.review"),
  ]
  function entryAddress(nextHost: string, port: number) {
    onEndpointChange(
      formatAddress({
        scheme: "udp",
        host: nextHost,
        port: Number.isFinite(port) ? String(port) : "",
        path: "",
      }),
      port
    )
  }
  return (
    <div className="flex min-w-0 flex-col gap-4" data-wg-step={step}>
      <ol
        aria-label={t("wgSetup.progress")}
        className="grid gap-2 sm:grid-cols-3"
      >
        {headings.map((title, index) => (
          <li
            key={title}
            aria-current={step === index ? "step" : undefined}
            className={`flex min-w-0 items-center gap-2 rounded-lg border p-3 text-ui ${step === index ? "border-primary/50 bg-primary/5" : "color-muted"}`}
          >
            <span
              aria-hidden
              className="flex size-6 shrink-0 items-center justify-center rounded-full border"
            >
              {index < step ? <CheckIcon className="size-3.5" /> : index + 1}
            </span>
            {title}
          </li>
        ))}
      </ol>
      {step === 0 && (
        <section className="flex flex-col gap-4 surface-panel p-4">
          <div>
            <h2 className="text-section">{t("wgSetup.chooseDevice")}</h2>
            <p className="mt-2 text-body color-muted">
              {t("wgSetup.chooseHelp")}
            </p>
          </div>
          <div
            className="grid min-w-0 gap-3 md:grid-cols-2"
            role="group"
            aria-label={t("wgSetup.chooseDevice")}
          >
            {purposes.map(({ value, title, help, Icon }) => (
              <button
                type="button"
                key={value}
                aria-pressed={kind === value}
                disabled={pending}
                onClick={() => onKindChange(value)}
                className={`flex min-w-0 items-start gap-3 rounded-lg border p-4 text-left ${kind === value ? "border-primary bg-primary/5" : "hover:bg-muted/30"}`}
              >
                <Icon
                  aria-hidden
                  className="mt-0.5 size-5 shrink-0 color-primary"
                />
                <span className="flex min-w-0 flex-1 flex-col gap-2">
                  <span className="text-section">{t(title)}</span>
                  <span className="text-body color-muted">{t(help)}</span>
                </span>
                {kind === value && (
                  <CheckIcon
                    aria-hidden
                    className="size-4 shrink-0 color-primary"
                  />
                )}
              </button>
            ))}
          </div>
        </section>
      )}
      {step === 1 && (
        <section className="flex min-w-0 flex-col gap-4 surface-panel p-4">
          <div>
            <h2 className="text-section">
              {t(
                external
                  ? "wgSetup.externalDetails"
                  : kind === "entry"
                    ? "wgSetup.entryDetails"
                    : "wgSetup.managedDetails"
              )}
            </h2>
            <p className="mt-2 text-body color-muted">
              {t(
                external
                  ? "wgSetup.externalDefaults"
                  : "wgSetup.managedDefaults"
              )}
            </p>
          </div>
          <FormInput
            id="wg-setup-name"
            label={t("wgSetup.deviceName")}
            value={config.displayName}
            placeholder={t(
              external ? "wgSetup.phoneName" : "wgSetup.serverName"
            )}
            disabled={pending}
            onChange={(event) => onChange({ displayName: event.target.value })}
          />
          {external ? (
            <>
              <InterfacePicker
                label={t("wgSetup.accessPoint")}
                value={config.accessPointWgId}
                members={members}
                disabled={pending}
                onChange={(id) =>
                  onChange({
                    accessPointWgId: id,
                    accessPointUuid:
                      members.find((member) => member.id === id)?.uuid ?? "",
                  })
                }
              />
              <p className="text-ui color-muted">
                {t("wgSetup.accessPointHelp")}
              </p>
              <AccessPointCheck config={accessPoint} />
              <Link
                className="w-fit text-ui text-link"
                to={`/wireguard/interfaces/create?${new URLSearchParams({ networkId: config.networkUuid, setupRole: "entry", returnTo })}`}
              >
                {t("wgSetup.addEntry")}
              </Link>
            </>
          ) : (
            <>
              <AgentCombobox
                label={t("wgSetup.agent")}
                value={config.agentId}
                onlineOnly
                disabled={pending}
                onChange={(agentId) => onChange({ agentId })}
              />
              <p className="text-ui color-muted">
                {t(
                  kind === "entry" ? "wgSetup.linuxEntry" : "wgSetup.agentHelp"
                )}
              </p>
              <Link
                className="w-fit text-ui text-link"
                to={`/agents?dialog=create&returnTo=${encodeURIComponent(returnTo)}`}
              >
                {t("setup.addDevice")}
              </Link>
              {kind === "managed" && (
                <div className="flex flex-col gap-2">
                  <p className="text-ui">{t("wgSetup.system")}</p>
                  <ToggleGroup
                    variant="outline"
                    aria-label={t("wgSetup.system")}
                    value={[
                      config.backendType === "kernel" ? "windows" : "linux",
                    ]}
                    onValueChange={([system]) => {
                      if (system)
                        onChange(
                          system === "windows"
                            ? {
                                backendType: "kernel",
                                wsListenPort: 0,
                                useGvisorNet: false,
                              }
                            : { backendType: "embedded", useGvisorNet: false }
                        )
                    }}
                  >
                    <ToggleGroupItem value="linux">Linux / NAS</ToggleGroupItem>
                    <ToggleGroupItem value="windows">Windows</ToggleGroupItem>
                  </ToggleGroup>
                  <p className="text-ui color-muted">
                    {t(
                      config.backendType === "kernel"
                        ? "wgSetup.windowsAgent"
                        : "wgSetup.linuxAgent"
                    )}
                  </p>
                </div>
              )}
              {kind === "entry" && (
                <>
                  <FormInput
                    id="wg-setup-host"
                    label={t("wgSetup.publicHost")}
                    value={host}
                    placeholder="203.0.113.10"
                    description={t("wgSetup.publicHostHelp")}
                    disabled={pending}
                    onChange={(event) => {
                      setHost(event.target.value)
                      entryAddress(event.target.value, config.listenPort)
                    }}
                  />
                  <FormInput
                    id="wg-setup-port"
                    label={t("wgSetup.udpPort")}
                    value={
                      Number.isFinite(config.listenPort)
                        ? String(config.listenPort)
                        : ""
                    }
                    inputMode="numeric"
                    disabled={pending}
                    error={
                      conflicts.some(
                        (conflict) =>
                          conflict.field === "listenPort" ||
                          conflict.field === "wsListenPort"
                      )
                        ? t("wgErrors.portConflict")
                        : undefined
                    }
                    onChange={(event) => {
                      const port = /^\d+$/.test(event.target.value)
                        ? Number(event.target.value)
                        : NaN
                      entryAddress(host, port)
                    }}
                  />
                  <p className="rounded-lg border bg-muted/30 p-3 text-body">
                    {t("wgSetup.firewall", {
                      port: config.listenPort || 51820,
                    })}
                  </p>
                  <p className="text-ui color-muted">
                    {t("wgSetup.entryPortMappingHelp", {
                      port: config.listenPort || 51820,
                    })}
                  </p>
                </>
              )}
              <ConfigurationLayout
                title={t("wgSetup.interfaceAdvanced")}
                open={interfaceOpen}
                onOpenChange={setInterfaceOpen}
              >
                {kind === "managed" && (
                  <FormInput
                    id="wg-setup-port"
                    label={t("wgSetup.udpPort")}
                    value={config.listenPort}
                    inputMode="numeric"
                    disabled={pending}
                    error={
                      conflicts.some((conflict) => conflict.port)
                        ? t("wgErrors.portConflict")
                        : undefined
                    }
                    onChange={(event) =>
                      onChange({ listenPort: Number(event.target.value) })
                    }
                  />
                )}
                <FormInput
                  id="wg-setup-interface"
                  label={t("wg.interfaceName")}
                  value={config.interfaceName}
                  description={t("wgSetup.interfaceHelp")}
                  disabled={pending}
                  error={
                    conflicts.some(
                      (conflict) => conflict.field === "interfaceName"
                    )
                      ? t("wgErrors.nameConflict")
                      : undefined
                  }
                  onChange={(event) =>
                    onChange({ interfaceName: event.target.value })
                  }
                />
              </ConfigurationLayout>
            </>
          )}
        </section>
      )}
      {step === 2 && (
        <section className="flex min-w-0 flex-col gap-4 surface-panel p-4">
          <h2 className="text-section">{t("wgSetup.review")}</h2>
          <div className="grid min-w-0 gap-3">
            <RuntimeGraphField label={t("wgSetup.deviceName")}>
              {config.displayName || config.interfaceName}
            </RuntimeGraphField>
            <RuntimeGraphField label={t("wg.type")}>
              {t(external ? "wgSetup.externalType" : "wg.managed")}
            </RuntimeGraphField>
            <RuntimeGraphField label={t("wg.localAddress")}>
              {config.localAddress || t("wgSetup.autoAddress")}
            </RuntimeGraphField>
            {external ? (
              <RuntimeGraphField label={t("wgSetup.accessPoint")}>
                {accessPoint
                  ? memberName(accessPoint)
                  : t("wgSetup.chooseEntry")}
              </RuntimeGraphField>
            ) : (
              <RuntimeGraphField label={t("wg.interfaceName")}>
                {config.interfaceName}
              </RuntimeGraphField>
            )}
            {kind === "entry" && (
              <RuntimeGraphField label={t("wg.access")}>
                {endpointText}
              </RuntimeGraphField>
            )}
          </div>
          {external && <AccessPointCheck config={accessPoint} />}
          <p className="rounded-lg border bg-muted/30 p-3 text-body">
            {t(external ? "wgSetup.afterExternal" : "wgSetup.afterManaged")}
          </p>
          <p className="text-ui color-muted">{t("wgSetup.submitAtTop")}</p>
        </section>
      )}
      <div className="flex justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={pending || step === 0}
          onClick={onPrevious}
        >
          <ArrowLeftIcon data-icon="inline-start" />
          {t("setup.previous")}
        </Button>
        {step < 2 && (
          <Button type="button" disabled={pending} onClick={onNext}>
            {t("setup.next")}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        )}
      </div>
    </div>
  )
}

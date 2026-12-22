import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"
import { useTranslation } from "react-i18next"
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { FormInput } from "@/components/base/form-input"
import { RequestError } from "@/components/base/request-error"
import { ConfigurationLayout } from "@/components/base/configuration-layout"
import { RuntimeGraphField } from "@/components/base/runtime-graph"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { XTCPFallbackField } from "@/components/frp/xtcp-fallback-field"
import { SecretInput } from "@/components/base/secret-input"
import { ResourceStatusBadge } from "@/components/base/status-badge"
import { AgentCombobox } from "@/components/agent/agent-combobox"
import { FRPServerCombobox } from "@/components/frp/frp-server-combobox"
import { GatewayConnectAddressField } from "@/components/frp/frp-client-gateway-field"
import { agentDetailOptions } from "@/lib/query/agent"
import { getAgentConnectionStatus } from "@/lib/agent-connection"
import { parseAddress, formatAddress } from "@/lib/address"
import {
  serviceAccessMode,
  xtcpFallbackEnabled,
  xtcpFallbackPatch,
  type ServiceDraft,
  type ProxyFormPatch,
} from "@/lib/service-config"
import type { FRPServerInfo } from "@/lib/pb/types_frp"
import type { evaluateServiceFormDraft } from "@/lib/service-form-draft"

export function ServiceSetupForm({
  value,
  view,
  server,
  onChange,
  onEdit,
  step,
  onStepChange,
  disabled,
  purpose,
}: {
  purpose?: string
  value: ServiceDraft
  view: ReturnType<typeof evaluateServiceFormDraft>
  server?: FRPServerInfo
  onChange(value: ServiceDraft): void
  onEdit(
    field: "target" | "listener" | "other" | "protocol",
    value: string | ProxyFormPatch
  ): void
  step: number
  onStepChange(step: number): void
  disabled: boolean
}) {
  const { t } = useTranslation()
  const [attempted, setAttempted] = useState(false)
  const node = useQuery({
    ...agentDetailOptions(value.agentId),
    enabled: !!value.agentId,
  })
  const gatewayNode = useQuery({
    ...agentDetailOptions(server?.agentId ?? ""),
    enabled: !!server?.agentId,
  })
  const [target, setTarget] = useState(() => parseAddress(view.targetText))
  const listener = parseAddress(view.listenerText)
  const privateService = serviceAccessMode(view.protocol) === "private"
  const missingKey =
    privateService && !String(view.fields.secretKey ?? "").trim()
  const online =
    getAgentConnectionStatus(node.error ? undefined : node.data?.agent).tone ===
    "success"
  const gatewayOnline =
    !server?.agentId ||
    getAgentConnectionStatus(
      gatewayNode.error ? undefined : gatewayNode.data?.agent
    ).tone === "success"
  const placementValid =
    !!value.agentId &&
    !!server &&
    !!server.connectUrls.length &&
    online &&
    gatewayOnline
  const nameValid =
    !!String(view.fields.name ?? "").trim() &&
    Array.from(String(view.fields.name ?? "").trim()).length <= 255
  const fieldsValid =
    nameValid &&
    !view.targetError &&
    !view.listenerError &&
    !!target.host &&
    !!target.port &&
    !missingKey
  const titles = [
    t("setup.chooseDevices"),
    t("setup.localService"),
    t("setup.review"),
  ]
  const address = view.generated?.host
    ? formatAddress({
        ...view.generated,
        scheme:
          purpose === "web" && view.protocol === "tcp"
            ? "http"
            : purpose === "ssh" && view.protocol === "tcp"
              ? "ssh"
              : view.generated.scheme,
      })
    : t("setup.addressPending")
  function next() {
    setAttempted(true)
    if ((step === 0 && placementValid) || (step === 1 && fieldsValid)) {
      setAttempted(false)
      onStepChange(step + 1)
    }
  }
  const targetEdit = (field: "host" | "port", text: string) => {
    const next = { ...target, [field]: text }
    setTarget(next)
    onEdit("target", formatAddress(next))
  }
  return (
    <div className="flex min-w-0 flex-col gap-4" data-setup-step={step}>
      <ol aria-label={t("setup.progress")} className="grid grid-cols-3 gap-2">
        {titles.map((title, index) => (
          <li
            key={title}
            aria-current={index === step ? "step" : undefined}
            className={`flex min-w-0 items-center gap-2 rounded-lg border p-3 text-ui ${index === step ? "border-primary/50 bg-primary/5" : "border-border bg-muted/30 color-muted"}`}
          >
            <span
              aria-hidden
              className="flex size-6 shrink-0 items-center justify-center rounded-full border"
            >
              {index < step ? <CheckIcon className="size-3.5" /> : index + 1}
            </span>
            <span>{title}</span>
          </li>
        ))}
      </ol>
      {step === 0 && (
        <section className="flex flex-col gap-4 surface-panel p-4">
          <div>
            <h2 className="text-section">{t("setup.chooseDevices")}</h2>
            <p className="mt-1 text-body color-muted">
              {t(privateService ? "setup.privateHelp" : "setup.devicesHelp")}
            </p>
          </div>
          <div className="grid items-start gap-4 md:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-2">
              <AgentCombobox
                value={value.agentId}
                label={t("setup.serviceDevice")}
                onlineOnly
                onChange={(agentId) => onChange({ ...value, agentId })}
                disabled={disabled}
                fieldError={
                  attempted && !value.agentId
                    ? t("setup.selectDevice")
                    : undefined
                }
              />
              <p className="text-ui color-muted">
                {t("setup.serviceDeviceHelp")}
              </p>
              {node.data?.agent && (
                <ResourceStatusBadge
                  status={getAgentConnectionStatus(
                    node.error ? undefined : node.data.agent
                  )}
                />
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              <FRPServerCombobox
                value={value.serverId}
                label={t("setup.publicGateway")}
                onChange={(serverId) =>
                  onChange({ ...value, serverId, connectUrl: "" })
                }
                disabled={disabled}
                fieldError={
                  attempted && !value.serverId
                    ? t("setup.selectGateway")
                    : undefined
                }
              />
              <p className="text-ui color-muted">
                {t("setup.publicGatewayHelp")}
              </p>
            </div>
          </div>
          {node.error && (
            <RequestError
              error={node.error}
              onRetry={() => void node.refetch()}
            />
          )}
          {gatewayNode.error && (
            <RequestError
              error={gatewayNode.error}
              onRetry={() => void gatewayNode.refetch()}
            />
          )}
          {attempted && !placementValid && (
            <p role="alert" className="text-ui color-destructive">
              {!value.agentId
                ? t("setup.selectDevice")
                : !value.serverId
                  ? t("setup.selectGateway")
                  : !online
                    ? t("setup.deviceOffline")
                    : !gatewayOnline
                      ? t("setup.gatewayOffline")
                      : t("setup.gatewayLoading")}
            </p>
          )}
          <div className="flex flex-wrap gap-4 text-ui">
            <Link
              className="text-link"
              to={`/agents?dialog=create&returnTo=${encodeURIComponent("/frp")}`}
            >
              {t("setup.addDevice")}
            </Link>
            <Link
              className="text-link"
              to="/frp/servers/create?setup=guided&returnTo=%2Ffrp"
            >
              {t("setup.addGateway")}
            </Link>
          </div>
          {server && (
            <ConfigurationLayout
              title={t("setup.connectionAdvanced")}
              defaultOpen={false}
            >
              <GatewayConnectAddressField
                server={server}
                value={value.connectUrl}
                onChange={(connectUrl) => onChange({ ...value, connectUrl })}
                disabled={disabled}
              />
              <p className="text-ui color-muted">
                {t("setup.connectionAutomatic")}
              </p>
            </ConfigurationLayout>
          )}
        </section>
      )}
      {step === 1 && (
        <section className="flex flex-col gap-4 surface-panel p-4">
          <div>
            <h2 className="text-section">{t("setup.localService")}</h2>
            <p className="mt-1 text-body color-muted">
              {t("setup.localServiceHelp")}
            </p>
          </div>
          <FormInput
            id="setup-service-name"
            label={t("setup.serviceName")}
            placeholder={t("setup.nameExample")}
            value={String(view.fields.name ?? "")}
            disabled={disabled}
            error={
              attempted && !nameValid ? t("setup.nameRequired") : undefined
            }
            onChange={(event) => onEdit("other", { name: event.target.value })}
          />
          <div className="grid items-start gap-4 md:grid-cols-2">
            <FormInput
              id="setup-local-host"
              label={t("setup.localHost")}
              value={target.host}
              placeholder="127.0.0.1"
              description={t("setup.localHostHelp")}
              disabled={disabled}
              onChange={(event) => targetEdit("host", event.target.value)}
              error={
                attempted && view.targetError ? t(view.targetError) : undefined
              }
            />
            <FormInput
              id="setup-local-port"
              label={t("setup.localPort")}
              value={target.port}
              inputMode="numeric"
              placeholder={view.protocol === "udp" ? "19132" : "8080"}
              description={t("setup.localPortHelp")}
              disabled={disabled}
              onChange={(event) => targetEdit("port", event.target.value)}
              error={
                attempted && view.targetError ? t(view.targetError) : undefined
              }
            />
          </div>
          {privateService ? (
            <>
              <ToggleGroup
                aria-label={t("common.protocol")}
                value={[view.protocol]}
                disabled={disabled}
                onValueChange={(values) => {
                  if (values[0]) onEdit("protocol", values[0])
                }}
              >
                <ToggleGroupItem value="stcp">STCP</ToggleGroupItem>
                <ToggleGroupItem value="xtcp">XTCP</ToggleGroupItem>
              </ToggleGroup>
              <SecretInput
                id="setup-private-key"
                label={t("service.secretKey")}
                value={String(view.fields.secretKey ?? "")}
                onChange={(secretKey) => onEdit("other", { secretKey })}
                disabled={disabled}
                description={t("connectionGuide.privateHelp")}
              />
              {view.protocol === "xtcp" && (
                <XTCPFallbackField
                  checked={xtcpFallbackEnabled(view.fields)}
                  disabled={disabled}
                  onChange={(enabled) =>
                    onEdit("other", xtcpFallbackPatch(view.fields, enabled))
                  }
                />
              )}
            </>
          ) : (
            <FormInput
              id="setup-public-port"
              label={t("setup.publicPort")}
              value={listener.port}
              inputMode="numeric"
              description={t("setup.publicPortHelp")}
              disabled={disabled}
              onChange={(event) =>
                onEdit(
                  "listener",
                  formatAddress({ ...listener, port: event.target.value })
                )
              }
              error={
                attempted && view.listenerError
                  ? t(view.listenerError.code)
                  : undefined
              }
            />
          )}
          {attempted && !fieldsValid && (
            <p role="alert" className="text-ui color-destructive">
              {t(missingKey ? "setup.secretRequired" : "setup.fixFields")}
            </p>
          )}
          <div className="rounded-lg border bg-muted/30 p-3 text-body">
            <p>{t("setup.loopbackExample")}</p>
            <p className="mt-2 color-muted">{t("setup.localCheck")}</p>
          </div>
        </section>
      )}
      {step === 2 && (
        <section className="flex flex-col gap-4 surface-panel p-4">
          <div>
            <h2 className="text-section">{t("setup.review")}</h2>
            <p className="mt-1 text-body color-muted">
              {t("setup.reviewHelp")}
            </p>
          </div>
          <div className="grid gap-3">
            <RuntimeGraphField label={t("setup.serviceName")}>
              {String(view.fields.name ?? "")}
            </RuntimeGraphField>
            <RuntimeGraphField label={t("setup.serviceDevice")}>
              {node.data?.agent?.name ?? value.agentId}
            </RuntimeGraphField>
            <RuntimeGraphField label={t("setup.publicGateway")}>
              {server?.name}
            </RuntimeGraphField>
            <RuntimeGraphField label={t("ingress.fields.connectUrl")}>
              {value.connectUrl ||
                server?.connectUrls[0] ||
                t("setup.addressPending")}
            </RuntimeGraphField>
            <RuntimeGraphField label={t("setup.localService")}>
              {view.targetText}
            </RuntimeGraphField>
            <RuntimeGraphField
              label={t(
                privateService ? "service.accessMode" : "setup.externalAddress"
              )}
            >
              {privateService
                ? xtcpFallbackEnabled(view.fields)
                  ? t("service.xtcpFallback")
                  : view.protocol.toUpperCase()
                : address}
            </RuntimeGraphField>
          </div>
          <div className="rounded-lg border bg-muted/30 p-3 text-body">
            <p>
              {privateService
                ? t(
                    xtcpFallbackEnabled(view.fields)
                      ? "service.xtcpFallbackHint"
                      : "connectionGuide.privateHelp"
                  )
                : t("setup.firewallHelp", {
                    protocol: view.protocol.toUpperCase(),
                    port: listener.port,
                  })}
            </p>
            {!privateService && (
              <p className="mt-2 color-muted">{t("setup.afterCreate")}</p>
            )}
          </div>
          {!placementValid && (
            <p role="alert" className="text-ui color-warning">
              {t("setup.deviceOffline")}
            </p>
          )}
        </section>
      )}
      <div className="flex items-center justify-between gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || step === 0}
          onClick={() => {
            setAttempted(false)
            onStepChange(step - 1)
          }}
        >
          <ArrowLeftIcon data-icon="inline-start" />
          {t("setup.previous")}
        </Button>
        {step < 2 ? (
          <Button
            type="button"
            disabled={disabled || node.isLoading || gatewayNode.isLoading}
            onClick={next}
          >
            {t("setup.next")}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        ) : (
          <p className="text-ui color-muted">{t("setup.submitAtTop")}</p>
        )}
      </div>
    </div>
  )
}

import { useTranslation } from "react-i18next"
import { useState } from "react"
import { Link } from "react-router"
import { AgentCombobox } from "@/components/agent/agent-combobox"
import { FormInput } from "@/components/base/form-input"
import { ConfigurationLayout } from "@/components/base/configuration-layout"
import { Switch } from "@/components/ui/switch"
import { FieldLabel } from "@/components/ui/field"
import { parseAddress } from "@/lib/address"
import {
  gatewaySetupAddress,
  isTunnelPort,
  type FRPServerFormValues,
} from "@/lib/frp-server-config"

function readPort(text: string) {
  return /^\d+$/.test(text) ? Number(text) : NaN
}

// 只提供基础字段；创建、版本和提交校验仍由 FRPServerEditor 负责。
export function FRPServerSetupForm({
  values,
  onChange,
  pending,
  invalid,
}: {
  values: FRPServerFormValues
  onChange(values: FRPServerFormValues): void
  pending: boolean
  invalid?: string
}) {
  const { t } = useTranslation()
  const address = parseAddress(
    values.connectUrls[0] ?? `tcp://:${values.bindPort}`
  )
  const [hostInput, setHostInput] = useState(
    values.accessHosts[0] ?? address.host
  )
  const [publicPort, setPublicPort] = useState(() => readPort(address.port))
  const [mapped, setMapped] = useState(
    !!values.connectUrls.length && publicPort !== values.bindPort
  )
  const tunnelPort = mapped ? publicPort : values.bindPort
  const bindError = !isTunnelPort(values.bindPort)
  const publicError = mapped && !isTunnelPort(publicPort)
  const checkPorts = invalid === "ports" || invalid === "address"
  const message =
    invalid === "name"
      ? t("ingress.invalid.name")
      : invalid === "node"
        ? t("ingress.invalid.node")
        : bindError || publicError
          ? t("address.errors.port")
          : invalid === "address"
            ? t("setup.gatewayHostInvalid")
            : t("ingress.invalid.ports")
  function changeAddress(
    host: string,
    bindPort: number,
    external = mapped ? publicPort : bindPort
  ) {
    onChange(gatewaySetupAddress(values, host, bindPort, external))
  }
  return (
    <section className="flex min-w-0 flex-col gap-4 surface-panel p-4">
      <div>
        <h2 className="text-section">{t("setup.gatewayTitle")}</h2>
        <p className="mt-1 text-body color-muted">{t("setup.gatewayHelp")}</p>
      </div>
      <FormInput
        id="gateway-setup-name"
        label={t("setup.gatewayName")}
        placeholder={t("setup.gatewayNameExample")}
        value={values.name}
        disabled={pending}
        error={invalid === "name" ? t("ingress.invalid.name") : undefined}
        onChange={(event) => onChange({ ...values, name: event.target.value })}
      />
      <div className="flex min-w-0 flex-col gap-2">
        <AgentCombobox
          label={t("setup.gatewayDevice")}
          value={values.agentId}
          onlineOnly
          disabled={pending}
          onChange={(agentId) => onChange({ ...values, agentId })}
          fieldError={
            invalid === "node" ? t("ingress.invalid.node") : undefined
          }
        />
        <p className="text-ui color-muted">{t("setup.gatewayDeviceHelp")}</p>
      </div>
      <FormInput
        id="gateway-setup-host"
        label={t("setup.gatewayHost")}
        value={hostInput}
        placeholder="203.0.113.10"
        description={t("setup.gatewayHostHelp")}
        disabled={pending}
        error={
          invalid === "address" && !bindError && !publicError
            ? t("setup.gatewayHostInvalid")
            : undefined
        }
        onChange={(event) => {
          setHostInput(event.target.value)
          changeAddress(event.target.value, values.bindPort)
        }}
      />
      <ConfigurationLayout
        title={t("setup.gatewayPortSettings")}
        defaultOpen={mapped || bindError}
        open={checkPorts && (bindError || publicError) ? true : undefined}
      >
        <FormInput
          id="gateway-setup-port"
          label={t("setup.gatewayPort")}
          value={
            Number.isFinite(values.bindPort) ? String(values.bindPort) : ""
          }
          inputMode="numeric"
          disabled={pending}
          description={t("setup.gatewayPortHelp")}
          error={checkPorts && bindError ? t("address.errors.port") : undefined}
          onChange={(event) =>
            changeAddress(hostInput, readPort(event.target.value))
          }
        />
        <div className="flex items-center gap-3">
          <Switch
            id="gateway-setup-mapped"
            disabled={pending}
            checked={mapped}
            onCheckedChange={(checked) => {
              setMapped(checked)
              changeAddress(
                hostInput,
                values.bindPort,
                checked ? publicPort : values.bindPort
              )
            }}
          />
          <FieldLabel className="text-ui" htmlFor="gateway-setup-mapped">
            {t("setup.gatewayMapped")}
          </FieldLabel>
        </div>
        {mapped && (
          <FormInput
            id="gateway-setup-public-port"
            label={t("setup.gatewayPublicPort")}
            value={Number.isFinite(publicPort) ? String(publicPort) : ""}
            inputMode="numeric"
            disabled={pending}
            description={t("setup.gatewayPublicPortHelp")}
            error={
              checkPorts && publicError ? t("address.errors.port") : undefined
            }
            onChange={(event) => {
              const port = readPort(event.target.value)
              setPublicPort(port)
              changeAddress(hostInput, values.bindPort, port)
            }}
          />
        )}
      </ConfigurationLayout>
      {invalid && (
        <p role="alert" className="text-ui color-destructive">
          {message}
        </p>
      )}
      <div className="rounded-lg border bg-muted/30 p-3 text-body">
        {!bindError && !publicError && (
          <p>
            {values.bindPort === tunnelPort
              ? t("setup.gatewayFirewall", { port: values.bindPort })
              : t("setup.gatewayMapping", {
                  external: tunnelPort,
                  local: values.bindPort,
                })}
          </p>
        )}
        <p className="mt-2 color-muted">{t("setup.gatewayAuto")}</p>
      </div>
      <Link
        className="w-fit text-ui text-link"
        to="/agents?dialog=create&returnTo=%2Ffrp%2Fservers%2Fcreate"
      >
        {t("setup.addDevice")}
      </Link>
    </section>
  )
}

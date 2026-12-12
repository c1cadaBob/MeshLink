import { useTranslation } from "react-i18next"
import { useState } from "react"
import { Link } from "react-router"
import { AgentCombobox } from "@/components/agent/agent-combobox"
import { FormInput } from "@/components/base/form-input"
import { ConfigurationLayout } from "@/components/base/configuration-layout"
import { formatAddress, parseAddress } from "@/lib/address"
import { validateFRPServerAddresses } from "@/lib/frp-server-config"
import type { FRPServerFormValues } from "@/lib/frp-server-config"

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
  function changeAddress(host: string, port: number) {
    onChange({
      ...values,
      bindPort: port,
      connectUrls: [
        formatAddress({
          scheme: "tcp",
          host,
          port: Number.isFinite(port) ? String(port) : "",
          path: "",
        }),
      ],
      accessHosts: host ? [host] : [],
    })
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
          invalid === "address" && validateFRPServerAddresses(values)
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
        defaultOpen={false}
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
          error={invalid === "ports" ? t("ingress.invalid.ports") : undefined}
          onChange={(event) =>
            changeAddress(
              hostInput,
              /^\d+$/.test(event.target.value)
                ? Number(event.target.value)
                : NaN
            )
          }
        />
      </ConfigurationLayout>
      <div className="rounded-lg border bg-muted/30 p-3 text-body">
        <p>
          {t("setup.gatewayFirewall", {
            port: Number.isFinite(values.bindPort) ? values.bindPort : "7000",
          })}
        </p>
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

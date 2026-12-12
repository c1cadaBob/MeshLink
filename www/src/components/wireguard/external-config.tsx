import { useEffect, useRef, useState } from "react"
import { Link } from "react-router"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { QRCodeSVG } from "qrcode.react"
import { DownloadIcon, QrCodeIcon, EyeOffIcon } from "lucide-react"
import { getExternalDeviceConf } from "@/lib/api/wireguard"
import { GetExternalDeviceConfRequest } from "@/lib/pb/api_wg"
import type { WireGuardConfig } from "@/lib/pb/types_wg"
import { externalConfigIdentity } from "@/lib/wireguard-setup"
import { interfaceDetailOptions } from "@/lib/query/wireguard"
import { downloadBlob } from "@/lib/utils"
import { OverviewSection } from "@/components/base/detail-overview"
import { RequestError } from "@/components/base/request-error"
import { CodeBlock } from "@/components/base/code-block"
import { ConfigurationLayout } from "@/components/base/configuration-layout"
import { Button } from "@/components/ui/button"

export function ExternalConfig({
  config,
  autoReveal = false,
}: {
  config: WireGuardConfig
  autoReveal?: boolean
}) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [visible, setVisible] = useState(true)
  const started = useRef(false)
  const exportConfig = useMutation({
    mutationKey: ["wireguard", "export", config.uuid],
    retry: false,
    gcTime: 0,
    mutationFn: async () => {
      const before = externalConfigIdentity(config)
      const response = await getExternalDeviceConf(
        GetExternalDeviceConfRequest.create({ wireguardUuid: config.uuid })
      )
      if (!response.conf) throw new Error(t("wgSetup.emptyConfig"))
      // 导出会更新服务端生成时间，读取最新资源再展示，避免把旧二维码当作当前配置。
      const current = await client.fetchQuery(
        interfaceDetailOptions(config.uuid)
      )
      if (current.confStale || externalConfigIdentity(current) !== before)
        throw new Error(t("wg.staleExport"))
      return { text: response.conf, identity: externalConfigIdentity(current) }
    },
  })
  const generate = exportConfig.mutate
  useEffect(() => {
    if (autoReveal && config.privateKey && !started.current) {
      started.current = true
      generate()
    }
  }, [autoReveal, config.privateKey, generate])
  const current =
    exportConfig.data &&
    exportConfig.data.identity === externalConfigIdentity(config) &&
    !config.confStale
  const text = current && visible ? exportConfig.data?.text : undefined
  const qrSupported =
    !!text &&
    !!config.privateKey &&
    new TextEncoder().encode(text).length <= 2200
  return (
    <OverviewSection title={t("wgSetup.scanTitle")}>
      <p className="text-body color-muted">{t("wgSetup.scanHelp")}</p>
      <ol
        className="grid min-w-0 gap-4 lg:grid-cols-3"
        aria-label={t("wgSetup.scanSteps")}
      >
        <li className="flex min-w-0 flex-col gap-2 rounded-lg border p-3">
          <h3 className="text-section">{t("wgSetup.installApp")}</h3>
          <p className="text-body color-muted">{t("wgSetup.installAppHelp")}</p>
          <div className="flex flex-wrap gap-3 text-ui">
            <a
              className="text-link"
              href="https://apps.apple.com/app/wireguard/id1441195209"
              target="_blank"
              rel="noreferrer"
            >
              iPhone / iPad
            </a>
            <a
              className="text-link"
              href="https://play.google.com/store/apps/details?id=com.wireguard.android"
              target="_blank"
              rel="noreferrer"
            >
              Android
            </a>
            <a
              className="text-link"
              href="https://www.wireguard.com/install/"
              target="_blank"
              rel="noreferrer"
            >
              {t("wgSetup.otherClients")}
            </a>
          </div>
        </li>
        <li className="flex min-w-0 flex-col gap-2 rounded-lg border p-3">
          <h3 className="text-section">{t("wgSetup.importApp")}</h3>
          <p className="text-body color-muted">{t("wgSetup.importAppHelp")}</p>
        </li>
        <li className="flex min-w-0 flex-col gap-2 rounded-lg border p-3">
          <h3 className="text-section">{t("wgSetup.testApp")}</h3>
          <p className="text-body color-muted">{t("wgSetup.testAppHelp")}</p>
          <Link
            className="w-fit text-ui text-link"
            to={`/wireguard/networks/detail?id=${encodeURIComponent(config.networkUuid)}&tab=interfaces`}
          >
            {t("wgSetup.viewAddresses")}
          </Link>
        </li>
      </ol>
      <p className="text-ui color-muted">{t("wg.exportHelp")}</p>
      {config.confStale && !exportConfig.isPending && (
        <p role="status" className="text-ui color-warning">
          {t("wg.staleExport")}
        </p>
      )}
      {!config.privateKey && (
        <p className="text-body color-warning">{t("wgSetup.byok")}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={exportConfig.isPending}
          onClick={() => {
            setVisible(true)
            generate()
          }}
        >
          <QrCodeIcon data-icon="inline-start" />
          {t(config.privateKey ? "wgSetup.showQR" : "wg.openExport")}
        </Button>
        {text && (
          <Button variant="outline" onClick={() => setVisible(false)}>
            <EyeOffIcon data-icon="inline-start" />
            {t("wgSetup.hideQR")}
          </Button>
        )}
      </div>
      {exportConfig.isPending && (
        <p role="status" className="text-ui color-muted">
          {t("wgSetup.generating")}
        </p>
      )}
      {exportConfig.error && <RequestError error={exportConfig.error} />}
      {text && (
        <div className="grid min-w-0 items-start gap-4 md:grid-cols-[auto_1fr]">
          {qrSupported ? (
            <div
              className="flex w-fit max-w-full flex-col gap-2 rounded-lg border bg-white p-3 text-black"
              data-wg-qr
            >
              <QRCodeSVG
                value={text}
                size={256}
                level="M"
                marginSize={4}
                role="img"
                aria-label={t("wgSetup.qrLabel", { name: config.displayName })}
                className="h-auto max-w-full"
              />
              <p className="text-center text-ui wrap-anywhere">
                {config.displayName}
              </p>
            </div>
          ) : (
            <p className="text-body color-muted">
              {t(config.privateKey ? "wgSetup.qrTooLarge" : "wgSetup.byok")}
            </p>
          )}
          <div className="flex min-w-0 flex-col gap-3">
            <h3 className="text-section">{t("wgSetup.samePhone")}</h3>
            <p className="text-body color-muted">
              {t("wgSetup.samePhoneHelp")}
            </p>
            <Button
              variant="outline"
              className="self-start"
              onClick={() =>
                downloadBlob(
                  new Blob([text], { type: "text/plain;charset=utf-8" }),
                  `wireguard-${config.uuid}.conf`
                )
              }
            >
              <DownloadIcon data-icon="inline-start" />
              {t("wg.download")}
            </Button>
            <p className="text-ui color-muted">{t("wg.exportInstructions")}</p>
            <p className="text-ui color-muted">{t("wgSetup.configUpdates")}</p>
          </div>
        </div>
      )}
      {text && (
        <ConfigurationLayout
          title={t("wgSetup.configText")}
          defaultOpen={false}
        >
          <CodeBlock
            value={text}
            label={t("wg.export")}
            copyLabel={t("common.actions.copyLabel", { label: t("wg.export") })}
          />
        </ConfigurationLayout>
      )}
      <p className="text-ui color-muted">{t("wgSetup.scanPrivacy")}</p>
    </OverviewSection>
  )
}

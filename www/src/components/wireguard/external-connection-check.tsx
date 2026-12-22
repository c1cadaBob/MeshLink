import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { RefreshCwIcon, SquareIcon } from "lucide-react"
import { checkExternalDevice } from "@/lib/api/wireguard"
import { GetWireGuardRuntimeInfoRequest } from "@/lib/pb/api_wg"
import type { WGDeviceRuntimeInfo, WireGuardConfig } from "@/lib/pb/types_wg"
import { formatAddress } from "@/lib/address"
import { checkDeviceProgress } from "@/lib/wireguard-check"
import { runtimeBytes, runtimeHandshake } from "@/lib/wireguard-runtime"
import { OverviewSection } from "@/components/base/detail-overview"
import {
  InformationField,
  InformationFields,
} from "@/components/base/basic-information"
import { RequestError } from "@/components/base/request-error"
import { Button } from "@/components/ui/button"

type Observation = {
  sample: WGDeviceRuntimeInfo
  progress: ReturnType<typeof checkDeviceProgress>
}

type CheckState = {
  running: boolean
  observation?: Observation
  error?: unknown
}

export function ExternalConnectionCheck({
  config,
}: {
  config: WireGuardConfig
}) {
  const { t } = useTranslation()
  const { uuid, accessPointUuid } = config
  const [run, setRun] = useState(0)
  const [state, setState] = useState<CheckState>({ running: false })
  function start() {
    setState({ running: true })
    setRun((n) => n + 1)
  }
  function stop() {
    setRun(0)
    setState({ running: false })
  }

  useEffect(() => {
    if (!run) return
    const controller = new AbortController()
    const { signal } = controller
    const request = GetWireGuardRuntimeInfoRequest.create({ uuid })
    let baseline: WGDeviceRuntimeInfo | undefined
    let previous: WGDeviceRuntimeInfo | undefined
    let next: number
    const deadline = window.setTimeout(() => {
      controller.abort()
      window.clearTimeout(next)
      setState((current) =>
        current.observation &&
        current.observation.progress.status !== "wgCheck.ready"
          ? { ...current, running: false }
          : { error: new Error("Access point check timed out"), running: false }
      )
    }, 60_000)
    async function poll() {
      try {
        const sample = (await checkExternalDevice(request, { signal }))
          .wgDeviceRuntimeInfo
        if (signal.aborted) return
        if (!sample) throw new Error("Missing access point report")
        const progress = checkDeviceProgress(
          sample,
          accessPointUuid,
          baseline,
          previous
        )
        baseline ??= sample
        previous = sample
        const running =
          progress.status !== "wgCheck.complete" &&
          progress.status !== "wgCheck.changed" &&
          progress.status !== "wgCheck.missing"
        setState({ running, observation: { sample, progress } })
        if (running) next = window.setTimeout(poll, 4_000)
        else window.clearTimeout(deadline)
      } catch (error) {
        if (signal.aborted) return
        window.clearTimeout(deadline)
        setState({ running: false, error })
      }
    }
    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(deadline)
      window.clearTimeout(next)
    }
  }, [run, uuid, accessPointUuid])

  return (
    <OverviewSection
      title={t("wgCheck.title")}
      actions={
        !state.error && (
          <Button
            type="button"
            variant="outline"
            onClick={state.running ? stop : start}
          >
            {state.running ? (
              <SquareIcon data-icon="inline-start" />
            ) : (
              <RefreshCwIcon data-icon="inline-start" />
            )}
            {t(
              state.running
                ? "wgCheck.stop"
                : run
                  ? "wgSetup.recheck"
                  : "wgCheck.start"
            )}
          </Button>
        )
      }
    >
      {state.error ? (
        <RequestError
          error={state.error}
          onRetry={start}
          message={t("wgCheck.unavailable")}
        />
      ) : state.observation ? (
        <ObservationDetails
          observation={state.observation}
          running={state.running}
        />
      ) : (
        <p role="status" className="text-body color-muted">
          {t(state.running ? "wgCheck.loading" : "wgCheck.intro")}
        </p>
      )}
    </OverviewSection>
  )
}

function ObservationDetails({
  observation,
  running,
}: {
  observation: Observation
  running: boolean
}) {
  const { t } = useTranslation()
  const { sample, progress } = observation
  const {
    udp_host: host,
    udp_port: port,
    observed_at_ms: observed,
  } = sample.extra
  const { listenPort, relayCapable } = sample
  const peer = sample.peers[0]
  if (progress.status === "wgCheck.changed")
    return <p role="status">{t("wgCheck.changed")}</p>
  const endpoint =
    host && Number(port) > 0 && Number(port) <= 65535
      ? formatAddress({ scheme: "udp", host, port, path: "" })
      : ""
  return (
    <>
      <div className="flex flex-col gap-2 text-body" role="status">
        {running && <p>{t("wgCheck.action")}</p>}
        <p
          className={
            progress.status === "wgCheck.complete"
              ? "color-success"
              : "color-muted"
          }
        >
          {t(progress.status)}
        </p>
      </div>
      <InformationFields>
        <InformationField label={t("wgCheck.observed")}>
          {new Date(Number(observed)).toLocaleString()}
        </InformationField>
        <InformationField label={t("wg.handshake")}>
          {peer ? runtimeHandshake(peer) : "—"}
          {progress.fresh && <> · {t("wgCheck.fresh")}</>}
        </InformationField>
        <InformationField label={t("wg.externalRx")}>
          {progress.rx !== undefined ? "+" + runtimeBytes(progress.rx) : "—"}
        </InformationField>
        <InformationField label={t("wg.externalTx")}>
          {progress.tx !== undefined ? "+" + runtimeBytes(progress.tx) : "—"}
        </InformationField>
        <InformationField label={t("wgCheck.public")}>
          {endpoint || "—"}
        </InformationField>
        <InformationField label={t("wg.listenPort")}>
          {listenPort || t("wg.unknown")}
        </InformationField>
      </InformationFields>
      {!endpoint && (
        <p className="text-ui color-warning">{t("wgSetup.entryNeedsUDP")}</p>
      )}
      {!!endpoint && listenPort > 0 && listenPort !== Number(port) && (
        <p className="text-ui wrap-anywhere color-muted">
          {t("wg.portForwardingMismatch", {
            host,
            publicPort: port,
            listenPort,
          })}{" "}
          {t("wgCheck.mapping", { port, listenPort })}
        </p>
      )}
      <p className="text-ui wrap-anywhere color-muted">
        {t("wgCheck.service", { ip: sample.virtualIp.split("/")[0] || "—" })}
      </p>
      {relayCapable !== true && (
        <p className="text-ui color-muted">
          {t(
            relayCapable === false
              ? "wgSetup.entryNoRelay"
              : "wgSetup.entryRelayUnknown"
          )}
        </p>
      )}
    </>
  )
}

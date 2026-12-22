import { useTranslation } from "react-i18next"
import { formatTimestamp, type Locale } from "@/i18n"
import { WireGuardLinkDialMode, type WireGuardConfig } from "@/lib/pb/types_wg"
import type { ConnectionPair } from "@/lib/wireguard-connections"
import {
  findRuntimePeer,
  connectionLatency,
  connectionPathState,
  memberName,
} from "@/lib/wireguard-connections"
import { endpointURI } from "@/lib/wireguard-configuration"
import { useInterfaceRuntime } from "@/lib/query/wireguard"
import { RequestError } from "@/components/base/request-error"
import { RuntimeGraphField } from "@/components/base/runtime-graph"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { InterfaceName } from "./controls"
import { RuntimePeerFields } from "./interface-runtime"
import { EndpointObservation } from "./endpoint-observation"

const dialLabels = {
  [WireGuardLinkDialMode.ACTIVE]: "wg.active",
  [WireGuardLinkDialMode.PASSIVE]: "wg.passive",
  [WireGuardLinkDialMode.AUTO]: "wg.auto",
  [WireGuardLinkDialMode.UNSPECIFIED]: "wg.unknown",
} as const

export function ConnectionDetails({
  pair,
  localInterfaceId,
  members,
}: {
  pair: ConnectionPair
  localInterfaceId: number
  members: readonly WireGuardConfig[]
}) {
  const { t } = useTranslation()
  return (
    <Tabs defaultValue={String(localInterfaceId)} className="gap-3">
      <TabsList aria-label={t("wg.from")}>
        {pair.directions.map((direction) => (
          <TabsTrigger
            key={direction.localId}
            value={String(direction.localId)}
          >
            {memberName(
              members.find((member) => member.id === direction.localId)
            )}
          </TabsTrigger>
        ))}
      </TabsList>
      {pair.directions.map((direction) => (
        <TabsContent key={direction.localId} value={String(direction.localId)}>
          <ConnectionDirectionDetails
            pair={pair}
            localId={direction.localId}
            members={members}
          />
        </TabsContent>
      ))}
    </Tabs>
  )
}
function ConnectionDirectionDetails({
  pair,
  localId,
  members,
}: {
  pair: ConnectionPair
  localId: number
  members: readonly WireGuardConfig[]
}) {
  const { t, i18n } = useTranslation()
  const selected = pair.directions.find(
    (direction) => direction.localId === localId
  )!
  const local = members.find((member) => member.id === localId)
  const peer = members.find((member) => member.id === selected.peerId)
  const { runtime, agentError, refetchAgent, nodeOffline } =
    useInterfaceRuntime(local, !!local && local.memberKind !== "external")
  const direction =
    nodeOffline || agentError ? { ...selected, observed: undefined } : selected
  const link = direction.planned ?? direction.candidate ?? direction.saved
  const pathState = connectionPathState(direction)
  const dialMode =
    direction.candidate?.dialMode ||
    direction.saved?.dialMode ||
    link?.dialMode ||
    WireGuardLinkDialMode.UNSPECIFIED
  const selectedEndpoint = direction.planned?.inUse
    ? direction.planned.toEndpoint
    : undefined
  const candidate = direction.candidate?.toEndpoint
  const observed = direction.observed
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-2">
        <RuntimeGraphField label={t("wg.from")}>
          <InterfaceName config={local} id={localId} />
        </RuntimeGraphField>
        <RuntimeGraphField label={t("wg.to")}>
          <InterfaceName config={peer} id={direction.peerId} />
        </RuntimeGraphField>
        <RuntimeGraphField label={t("wg.pathState")}>
          {t(pathState)}
        </RuntimeGraphField>
        <RuntimeGraphField label={t("wg.dialMode")}>
          {t(dialLabels[dialMode] ?? "wg.unknown")}
        </RuntimeGraphField>
        <RuntimeGraphField label={t("wg.configured")}>
          {direction.saved?.toEndpoint
            ? endpointURI(direction.saved.toEndpoint)
            : t("wg.autoEndpoint")}
        </RuntimeGraphField>
        {selectedEndpoint && (
          <RuntimeGraphField label={t("wg.plannedEndpoint")}>
            <EndpointObservation endpoint={selectedEndpoint} />
          </RuntimeGraphField>
        )}
        {candidate &&
          endpointURI(candidate) !== endpointURI(selectedEndpoint) && (
            <RuntimeGraphField label={t("wg.candidateEndpoint")}>
              <EndpointObservation endpoint={candidate} />
            </RuntimeGraphField>
          )}
        <RuntimeGraphField label={t("wg.reportedEndpoint")}>
          {observed?.runtimeEndpoint || "—"}
        </RuntimeGraphField>
        <RuntimeGraphField label={t("wg.reportedAt")}>
          {formatTimestamp(
            observed?.reportedAtMs ?? 0n,
            i18n.resolvedLanguage as Locale
          ) ?? "—"}
        </RuntimeGraphField>
        {observed?.activeTransport && (
          <RuntimeGraphField label={t("wg.reportedTransport")}>
            {observed.activeTransport.toUpperCase()}
          </RuntimeGraphField>
        )}
        <RuntimeGraphField label={t("wg.routingLatency")}>
          {connectionLatency(direction.candidate ?? direction.planned)}
        </RuntimeGraphField>
        <RuntimeGraphField label={t("wg.upBandwidth")}>
          {link ? `${link.upBandwidthMbps} Mbps` : "—"}
        </RuntimeGraphField>
        <RuntimeGraphField label={t("wg.downBandwidth")}>
          {link ? `${link.downBandwidthMbps} Mbps` : "—"}
        </RuntimeGraphField>
        <RuntimeGraphField label={t("wg.rate")}>
          {observed ? `${(observed.rateBps / 1e6).toFixed(2)} Mbps` : "—"}
        </RuntimeGraphField>
        <RuntimeGraphField label="ID">
          {direction.saved?.uuid || "—"}
        </RuntimeGraphField>
      </div>
      <p className="text-ui color-muted">{t("wg.routeNote")}</p>
      {agentError && <RequestError error={agentError} onRetry={refetchAgent} />}
      {!nodeOffline && runtime.error && (
        <RequestError
          error={runtime.error}
          onRetry={() => void runtime.refetch()}
        />
      )}
      {local?.memberKind !== "external" && (
        <>
          <h3 className="text-section">{t("wg.peerRuntime")}</h3>
          <RuntimePeerFields
            peer={findRuntimePeer(
              nodeOffline || agentError || runtime.error
                ? undefined
                : runtime.data,
              peer
            )}
            config={peer}
          />
        </>
      )}
    </div>
  )
}

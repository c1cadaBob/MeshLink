import type { GetNetworkTopologyResponse } from "./pb/api_wg"
import type {
  WireGuardConfig,
  WireGuardLink,
  WGDeviceRuntimeInfo,
} from "./pb/types_wg"

export type ConnectionDirection = {
  localId: number
  peerId: number
  saved?: WireGuardLink
  planned?: WireGuardLink
  candidate?: WireGuardLink
  /** 两份拓扑都可能附带同向的 Peer 上报。只有近期上报才保留为观测。 */
  observed?: WireGuardLink
}
export type ConnectionPair = {
  id: string
  source: "manual" | "automatic" | "external"
  used: boolean
  directions: [ConnectionDirection, ConnectionDirection]
}

// 与服务端 isUnreachableLatency 兼容，旧节点还可能返回 MaxInt32。
function unreachable(latency?: number) {
  return latency === 4294967295 || latency === 2147483647
}

function probeFailed(direction: ConnectionDirection) {
  return (
    unreachable(direction.candidate?.latencyMs) ||
    unreachable(direction.planned?.latencyMs)
  )
}

export function connectionPathState(direction: ConnectionDirection) {
  if (probeFailed(direction)) return "wg.pathStates.unreachable"
  if (direction.planned?.inUse) {
    return direction.observed?.recentHandshake
      ? "wg.pathStates.handshake"
      : "wg.pathStates.planned"
  }
  if (direction.candidate || direction.planned) return "wg.pathStates.candidate"
  return direction.saved ? "wg.pathStates.configured" : "wg.unknown"
}

// 选路延迟可以是默认权重。只有被采用、有近期握手且采样期内有流量的链路才能显示动效。
export function connectionVisual(pair: ConnectionPair) {
  const failed = pair.directions.some(probeFailed)
  const confirmed = pair.directions.filter(
    ({ planned, observed }) => planned?.inUse && observed?.recentHandshake
  )
  const latency = Math.max(
    ...confirmed.map(
      ({ candidate, planned }) =>
        candidate?.latencyMs || planned?.latencyMs || 0
    )
  )
  return {
    unreachable: failed,
    latencyMs: !failed && latency > 0 ? latency : undefined,
    animated:
      pair.used &&
      !failed &&
      confirmed.some(
        ({ observed }) =>
          !!observed?.runtimeEndpoint &&
          !!observed.activeTransport &&
          observed.rateBps > 0
      ),
  }
}

function recentObservation(direction: ConnectionDirection, now: number) {
  const { planned, candidate } = direction
  const report =
    !planned || (candidate && candidate.reportedAtMs > planned.reportedAtMs)
      ? candidate
      : planned
  if (!report?.reportedAtMs || report.runtimeEndpoint === undefined) return
  const age = now - Number(report.reportedAtMs)
  if (age >= 0 && age <= 120_000) return report
}

export function pairConnections(
  members: readonly WireGuardConfig[],
  planned: GetNetworkTopologyResponse,
  candidates: GetNetworkTopologyResponse,
  saved: readonly WireGuardLink[],
  sampledAt: number | null = Date.now()
): ConnectionPair[] {
  const pairs = new Map<string, ConnectionPair>()
  const memberMap = new Map(members.map((member) => [member.id, member]))
  for (const [kind, links] of [
    ["saved", saved],
    ["candidate", Object.values(candidates.adjs).flatMap((adj) => adj.links)],
    ["planned", Object.values(planned.adjs).flatMap((adj) => adj.links)],
  ] as const) {
    for (const link of links) {
      const a = Math.min(link.fromWireguardId, link.toWireguardId)
      const b = Math.max(link.fromWireguardId, link.toWireguardId)
      if (!a || a === b) continue
      const id = `${a}:${b}`
      let pair = pairs.get(id)
      if (!pair) {
        pair = {
          id,
          source: [a, b].some(
            (id) => memberMap.get(id)?.memberKind === "external"
          )
            ? "external"
            : "automatic",
          used: false,
          directions: [
            { localId: a, peerId: b },
            { localId: b, peerId: a },
          ],
        }
        pairs.set(id, pair)
      }
      const direction = pair.directions.find(
        (row) => row.localId === link.fromWireguardId
      )!
      direction[kind] = link
      if (kind === "saved") pair.source = "manual"
      if (kind === "planned" && link.inUse) pair.used = true
    }
  }
  if (sampledAt !== null) {
    for (const pair of pairs.values()) {
      for (const direction of pair.directions)
        direction.observed = recentObservation(direction, sampledAt)
    }
  }
  return [...pairs.values()]
}
export function routeDirections(
  pairs: readonly ConnectionPair[],
  ids: readonly number[]
) {
  const index = new Map(pairs.map((pair) => [pair.id, pair]))
  return ids.map((to, i) => {
    if (i === 0) return
    const from = ids[i - 1]
    return index
      .get(`${Math.min(from, to)}:${Math.max(from, to)}`)
      ?.directions.find((direction) => direction.localId === from)
  })
}

export function memberName(config?: WireGuardConfig): string {
  return (
    config?.displayName ||
    config?.agentId ||
    config?.interfaceName ||
    config?.uuid ||
    "—"
  )
}
export function memberURL(id: string): string {
  return `/wireguard/interfaces/detail?id=${id}`
}
export function normalizeWGKey(key: string): string {
  if (!/^[a-f\d]{64}$/i.test(key)) return key
  return btoa(
    String.fromCharCode(...key.match(/../g)!.map((byte) => parseInt(byte, 16)))
  )
}
export function findRuntimePeer(
  runtime: WGDeviceRuntimeInfo | undefined,
  peer: WireGuardConfig | undefined
) {
  if (!runtime || !peer) return undefined
  return runtime.peers.find((record) => {
    const key = normalizeWGKey(record.publicKey)
    return (
      (peer.publicKey && key === normalizeWGKey(peer.publicKey)) ||
      Object.entries(runtime.peerConfigMap).some(
        ([publicKey, config]) =>
          config.id === peer.id && normalizeWGKey(publicKey) === key
      )
    )
  })
}
export function connectionLatency(link?: WireGuardLink) {
  if (!link?.latencyMs) return "—"
  return unreachable(link.latencyMs) ? "∞" : `${link.latencyMs} ms`
}

export function connectionLatencyTone(latency?: number, failed = false) {
  if (failed || unreachable(latency)) return "destructive"
  if (!latency) return "muted-foreground"
  if (latency < 50) return "success"
  if (latency < 150) return "warning"
  return "destructive"
}

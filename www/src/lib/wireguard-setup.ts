import type { AgentConnectionInfo } from "./pb/types_agent"
import type { WireGuardConfig, WGDeviceRuntimeInfo } from "./pb/types_wg"
import { formatAddress } from "./address"

export const wireGuardSetupKinds = [
  "mobile",
  "computer",
  "managed",
  "entry",
] as const
export type WireGuardSetupKind = (typeof wireGuardSetupKinds)[number]
export function readWireGuardSetupKind(
  value: string | null
): WireGuardSetupKind {
  return wireGuardSetupKinds.find((kind) => kind === value) ?? "mobile"
}
export function wireGuardUDPAddress(config: WireGuardConfig) {
  const endpoint = config.advertisedEndpoints.find(
    (ep) =>
      (!ep.type || ep.type === "udp") &&
      !!ep.host &&
      ep.port > 0 &&
      ep.port <= 65535
  )
  return endpoint
    ? formatAddress({
        scheme: "udp",
        host: endpoint.host,
        port: String(endpoint.port),
        path: "",
      })
    : ""
}

/** Public UDP ports may differ from the local listen port only when an upstream
 * router/cloud NAT forwards the public port to the node's local listen port. */
export function wireGuardUDPPortForwardingMismatches(config: WireGuardConfig) {
  if (config.memberKind === "external") return []
  const listenPort = config.listenPort
  if (!Number.isInteger(listenPort) || listenPort < 1 || listenPort > 65535)
    return []

  const seen = new Set<string>()
  return config.advertisedEndpoints.flatMap((endpoint) => {
    const publicPort = endpoint.port
    if (
      (endpoint.type && endpoint.type.toLowerCase() !== "udp") ||
      !endpoint.host ||
      !Number.isInteger(publicPort) ||
      publicPort < 1 ||
      publicPort > 65535 ||
      publicPort === listenPort
    )
      return []
    const key = `${endpoint.host}:${publicPort}`
    if (seen.has(key)) return []
    seen.add(key)
    return [{ host: endpoint.host, publicPort, listenPort }]
  })
}

// 新手流程只在实际运行信息确认能力后继续；配置地址本身不能证明节点可用。
export function wireGuardAccessIssue(
  config: WireGuardConfig | undefined,
  connection: AgentConnectionInfo | undefined,
  runtime: WGDeviceRuntimeInfo | undefined,
  failed = false
) {
  if (!config || config.memberKind === "external")
    return "wgSetup.chooseEntry" as const
  if (!wireGuardUDPAddress(config)) return "wgSetup.entryNeedsUDP" as const
  if (failed) return "wgSetup.entryCheckFailed" as const
  if (connection?.online === false) return "wgSetup.entryOffline" as const
  if (!connection?.online || !runtime) return "wgSetup.entryChecking" as const
  if (runtime.errno) return "wgSetup.entryFailed" as const
  if (runtime.relayCapable === false) return "wgSetup.entryNoRelay" as const
  if (runtime.relayCapable !== true) return "wgSetup.entryRelayUnknown" as const
}
export function externalConfigIdentity(config: WireGuardConfig) {
  return JSON.stringify([
    config.uuid,
    config.publicKey,
    config.panelManagedKey,
    config.localAddress,
    config.accessPointUuid,
    config.accessPointWgId,
    config.dnsServers,
  ])
}

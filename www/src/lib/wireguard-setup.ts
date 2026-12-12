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
    config.privateKey,
    config.localAddress,
    config.accessPointUuid,
    config.accessPointWgId,
    config.dnsServers,
  ])
}

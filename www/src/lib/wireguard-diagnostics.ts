import { ApiError } from "./api/request"
import type { ApiErrorDiagnostic } from "./api/diagnostic"
import type { WireGuardConfig } from "./pb/types_wg"
import { parseEndpoint } from "./wireguard-configuration"

export type InterfaceConflict = ApiErrorDiagnostic["conflicts"][number]
export function interfaceConfigurationConflicts(
  draft: WireGuardConfig,
  members: readonly WireGuardConfig[]
): InterfaceConflict[] {
  if (draft.memberKind === "external" || !draft.agentId) return []
  const ws = draft.wsListenPort || draft.listenPort
  return members.flatMap((other) => {
    if (
      other.agentId !== draft.agentId ||
      other.memberKind === "external" ||
      (draft.uuid && other.uuid === draft.uuid) ||
      (draft.id && other.id === draft.id)
    )
      return []
    const owner = {
      resourceUuid: other.uuid,
      interfaceName: other.interfaceName,
      displayName: other.displayName,
    }
    const conflicts: InterfaceConflict[] = []
    if (draft.listenPort > 0 && draft.listenPort === other.listenPort)
      conflicts.push({
        ...owner,
        field: "listenPort",
        protocol: "UDP",
        port: draft.listenPort,
      })
    if (ws > 0 && ws === (other.wsListenPort || other.listenPort))
      conflicts.push({
        ...owner,
        field: "wsListenPort",
        protocol: "TCP/WS",
        port: ws,
      })
    if (draft.interfaceName && draft.interfaceName === other.interfaceName)
      conflicts.push({ ...owner, field: "interfaceName" })
    return conflicts
  })
}
export function unusedInterfaceSettings(
  draft: WireGuardConfig,
  members: readonly WireGuardConfig[]
) {
  const others = members.filter(
    (m) =>
      m.agentId === draft.agentId &&
      m.memberKind !== "external" &&
      !(draft.uuid && m.uuid === draft.uuid) &&
      !(draft.id && m.id === draft.id)
  )
  const ports = new Set(
    others.flatMap((m) => [m.listenPort, m.wsListenPort || m.listenPort])
  )
  let port = 51820
  while (port <= 65535 && ports.has(port)) port++
  let index = 0
  const names = new Set(others.map((m) => m.interfaceName))
  while (names.has(`wg${index}`)) index++
  return { port: port <= 65535 ? port : undefined, interfaceName: `wg${index}` }
}
export function interfaceEndpointMismatch(
  config: WireGuardConfig,
  text: string
) {
  if (config.memberKind === "external" || !text.trim()) return
  try {
    const endpoint = parseEndpoint(text, 0, config.agentId)
    const listener =
      endpoint.type === "udp"
        ? config.listenPort
        : config.wsListenPort || config.listenPort
    return endpoint.port !== listener
      ? {
          port: endpoint.port,
          listener,
          protocol: endpoint.type === "udp" ? "UDP" : "TCP/WS",
        }
      : undefined
  } catch {
    return
  }
}
export function wireGuardErrorAdvice(error: unknown) {
  if (!(error instanceof Error)) return
  const message = error.message.toLowerCase()
  if (
    (message.includes("tun") || message.includes("init network")) &&
    (message.includes("operation not permitted") ||
      message.includes("permission denied"))
  )
    return {
      title: "wgErrors.tunTitle",
      help: "wgErrors.tunHelp",
      command: "test -c /dev/net/tun && ls -l /dev/net/tun\nid",
    } as const
  if (
    message.includes("read-only file system") &&
    (message.includes("/proc/sys") || message.includes("forward"))
  )
    return {
      title: "wgErrors.sysctlTitle",
      help: "wgErrors.sysctlHelp",
      command: "sysctl net.ipv4.ip_forward\nmount | grep /proc/sys",
    } as const
  if (
    message.includes("iptables") &&
    (message.includes("not found") || message.includes("executable file"))
  )
    return {
      title: "wgErrors.iptablesTitle",
      help: "wgErrors.iptablesHelp",
      command: "command -v iptables\nsysctl net.ipv4.ip_forward",
    } as const
  if (
    message.includes("address already in use") ||
    message.includes("only one usage of each socket")
  )
    return {
      title: "wgErrors.socketTitle",
      help: "wgErrors.socketHelp",
      command: "sudo ss -lunp\nsudo ss -ltnp",
    } as const
  if (
    error instanceof ApiError &&
    (error.diagnostic?.reason === "wireguard_port_in_use" ||
      message.includes("listen port is already used on this node"))
  )
    return {
      title: "wgErrors.portConflict",
      help: "wgErrors.portHelp",
    } as const
  if (
    error instanceof ApiError &&
    (error.diagnostic?.reason === "wireguard_interface_name_in_use" ||
      message.includes("interface name is already used on this node"))
  )
    return {
      title: "wgErrors.nameConflict",
      help: "wgErrors.nameHelp",
    } as const
  if (message.includes("not relay capable"))
    return {
      title: "wgErrors.relayTitle",
      help: "wgErrors.relayHelp",
      command: "sysctl net.ipv4.ip_forward",
    } as const
}

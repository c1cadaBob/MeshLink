export type ApiErrorDiagnostic = {
  reason: "wireguard_port_in_use" | "wireguard_interface_name_in_use"
  agentId: string
  conflicts: Array<{
    field: "listenPort" | "wsListenPort" | "interfaceName"
    port?: number
    protocol?: string
    resourceUuid?: string
    interfaceName?: string
    displayName?: string
  }>
}
// Error data is optional and versioned by reason. Malformed/unknown payloads retain the ordinary error.
export function readApiErrorDiagnostic(
  data?: string
): ApiErrorDiagnostic | undefined {
  if (!data || data.length > 100_000) return
  try {
    const value: unknown = JSON.parse(data)
    if (!value || typeof value !== "object") return
    const item = value as Record<string, unknown>
    if (
      !["wireguard_port_in_use", "wireguard_interface_name_in_use"].includes(
        String(item.reason)
      ) ||
      typeof item.agentId !== "string" ||
      !Array.isArray(item.conflicts)
    )
      return
    const conflicts: ApiErrorDiagnostic["conflicts"] = []
    for (const entry of item.conflicts) {
      if (
        !entry ||
        typeof entry !== "object" ||
        !["listenPort", "wsListenPort", "interfaceName"].includes(entry.field)
      )
        return
      if (
        entry.port !== undefined &&
        (!Number.isInteger(entry.port) || entry.port < 1 || entry.port > 65535)
      )
        return
      if (
        ["protocol", "resourceUuid", "interfaceName", "displayName"].some(
          (key) => entry[key] !== undefined && typeof entry[key] !== "string"
        )
      )
        return
      conflicts.push({
        field: entry.field,
        ...(entry.port !== undefined ? { port: entry.port } : {}),
        ...(entry.protocol !== undefined ? { protocol: entry.protocol } : {}),
        ...(entry.resourceUuid !== undefined
          ? { resourceUuid: entry.resourceUuid }
          : {}),
        ...(entry.interfaceName !== undefined
          ? { interfaceName: entry.interfaceName }
          : {}),
        ...(entry.displayName !== undefined
          ? { displayName: entry.displayName }
          : {}),
      })
    }
    return {
      reason: item.reason as ApiErrorDiagnostic["reason"],
      agentId: item.agentId,
      conflicts,
    }
  } catch {
    return
  }
}

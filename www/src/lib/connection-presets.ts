import { defaultServiceDraft } from "./service-config"
import { FRPConfigFormat } from "./pb/types_frp"

export const servicePresets = ["ssh", "web", "tcp", "udp", "private"] as const
export type ServicePreset = (typeof servicePresets)[number]

export function readServicePreset(
  value: string | null
): ServicePreset | undefined {
  return servicePresets.find((preset) => preset === value)
}

// Templates only initialize a new draft; the existing editor validates and submits it.
export function servicePresetDraft(preset?: ServicePreset) {
  const draft = defaultServiceDraft()
  if (!preset) return draft
  const privateService = preset === "private"
  const proxy = {
    name:
      preset === "tcp" ? "" : preset === "private" ? "private-service" : preset,
    type: privateService ? "stcp" : preset === "udp" ? "udp" : "tcp",
    localIP: "127.0.0.1",
    localPort: preset === "ssh" ? 22 : 8080,
    ...(!privateService && {
      remotePort: preset === "ssh" ? 10022 : preset === "web" ? 18080 : 20000,
    }),
    ...(privateService && { secretKey: "" }),
  }
  return {
    ...draft,
    configFormat: FRPConfigFormat.FRP_CONFIG_FORMAT_JSON,
    rawConfig: JSON.stringify({ proxies: [proxy] }, null, 2),
  }
}

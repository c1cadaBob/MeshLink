import { useTranslation } from "react-i18next"
import { formatTimestamp, type Locale } from "@/i18n"
import type { Endpoint } from "@/lib/pb/types_wg"
import { endpointURI } from "@/lib/wireguard-configuration"

export function EndpointObservation({ endpoint }: { endpoint: Endpoint }) {
  const { t, i18n } = useTranslation()
  const timestamp = formatTimestamp(
    endpoint.discoveredAtMs,
    i18n.resolvedLanguage as Locale
  )
  const source = endpoint.discoverySource
  return (
    <div className="flex min-w-0 flex-col gap-1 wrap-anywhere">
      <span>{endpointURI(endpoint)}</span>
      {source && (
        <span className="text-ui color-muted">
          {source === "stun"
            ? "STUN"
            : source === "ipv6"
              ? "IPv6"
              : t("wg.unknown")}
          {timestamp && ` · ${timestamp}`}
        </span>
      )}
    </div>
  )
}

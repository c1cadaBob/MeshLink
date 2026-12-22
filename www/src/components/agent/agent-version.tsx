import { useTranslation } from "react-i18next"
import type { AgentInfo } from "@/lib/pb/types_agent"
import { buildRevision } from "@/lib/platform-overview"

export function AgentVersion({ agent }: { agent: AgentInfo }) {
  const { t } = useTranslation()
  const { connection } = agent
  const revision = buildRevision(connection?.buildRevision)
  if (!connection?.online) return <>—</>
  return (
    <span className="grid gap-1 wrap-anywhere">
      <span>{connection.programVersion || t("common.unknown")}</span>
      <span className="flex flex-wrap gap-x-2 text-ui color-muted">
        <span>FRP {connection.frpVersion || t("common.unknown")}</span>
        <span title={revision}>
          {t("metrics.revision")}{" "}
          {revision?.slice(0, 10) || t("common.unknown")}
        </span>
      </span>
    </span>
  )
}

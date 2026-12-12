import { Link } from "react-router"
import { useTranslation } from "react-i18next"
import {
  ArrowRightIcon,
  CableIcon,
  NetworkIcon,
  TerminalIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"

export function ConnectionMethods({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation()
  const methods = [
    {
      to: "/frp",
      code: "01 / FRP",
      icon: CableIcon,
      title: t("connectionGuide.frpTitle"),
      description: t("connectionGuide.frpDescription"),
      example: t("connectionGuide.frpExample"),
      action: t("connectionGuide.configureFRP"),
    },
    {
      to: "/wireguard",
      code: "02 / WIREGUARD",
      icon: NetworkIcon,
      title: t("connectionGuide.wgTitle"),
      description: t("connectionGuide.wgDescription"),
      example: t("connectionGuide.wgExample"),
      action: t("connectionGuide.configureWG"),
    },
    {
      to: "/access",
      code: "03 / ACCESS",
      icon: TerminalIcon,
      title: t("connectionGuide.accessTitle"),
      description: t("connectionGuide.accessDescription"),
      example: t("connectionGuide.accessExample"),
      action: t("connectionGuide.configureAccess"),
    },
  ]
  return (
    <div
      className={cn(
        "connection-methods grid min-w-0 gap-4 lg:grid-cols-3",
        compact && "connection-methods-compact"
      )}
    >
      {methods.map(
        ({ to, code, icon: Icon, title, description, example, action }) => (
          <section
            key={to}
            className="connection-method flex min-w-0 flex-col gap-3 surface-panel p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption color-muted">{code}</span>
              <Icon aria-hidden="true" className="size-4 color-primary" />
            </div>
            <h2 className="flex items-center gap-2 text-section">{title}</h2>
            <p className="text-body color-muted">{description}</p>
            {!compact && (
              <p className="border-l-2 pl-3 text-table">{example}</p>
            )}
            <Link
              className="method-action mt-auto inline-flex w-fit items-center gap-2 text-ui text-link"
              to={to}
            >
              {action}
              <ArrowRightIcon aria-hidden="true" className="size-4" />
            </Link>
          </section>
        )
      )}
    </div>
  )
}

import { Link } from "react-router"
import { useTranslation } from "react-i18next"
import {
  ArrowRightIcon,
  CableIcon,
  LockIcon,
  NetworkIcon,
  TerminalIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"

export function ConnectionMethods({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation()
  const methods = [
    {
      to: "/frp",
      code: "FRP",
      icon: CableIcon,
      title: t(
        compact ? "connectionGuide.frpTitle" : "connectionGuide.publicGoal"
      ),
      description: t(
        compact
          ? "connectionGuide.frpDescription"
          : "connectionGuide.publicHelp"
      ),
      example: t("connectionGuide.frpExample"),
      action: t("connectionGuide.configureFRP"),
    },
    ...(!compact
      ? [
          {
            to: "/frp?preset=private",
            code: "STCP",
            icon: LockIcon,
            title: t("connectionGuide.privateGoal"),
            description: t("connectionGuide.privateHelp"),
            example: t("connectionGuide.privateExample"),
            action: t("setup.privateTitle"),
          },
        ]
      : []),
    {
      to: "/wireguard",
      code: "WIREGUARD",
      icon: NetworkIcon,
      title: t(compact ? "connectionGuide.wgTitle" : "connectionGuide.wgGoal"),
      description: t("connectionGuide.wgDescription"),
      example: t("connectionGuide.wgExample"),
      action: t("connectionGuide.configureWG"),
    },
    {
      to: "/access",
      code: "ACCESS",
      icon: TerminalIcon,
      title: t(
        compact ? "connectionGuide.accessTitle" : "connectionGuide.accessGoal"
      ),
      description: t("connectionGuide.accessDescription"),
      example: t("connectionGuide.accessExample"),
      action: t("connectionGuide.configureAccess"),
    },
  ]
  return (
    <div
      className={cn(
        "connection-methods grid min-w-0 gap-4",
        compact ? "connection-methods-compact lg:grid-cols-3" : "md:grid-cols-2"
      )}
    >
      {methods.map(
        (
          { to, code, icon: Icon, title, description, example, action },
          index
        ) => (
          <section
            key={to}
            className="connection-method flex min-w-0 flex-col gap-3 surface-panel p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-caption color-muted">
                0{index + 1} / {code}
              </span>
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

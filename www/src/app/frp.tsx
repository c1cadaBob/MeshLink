import { Link, useSearchParams } from "react-router"
import { useTranslation } from "react-i18next"
import { useQuery } from "@tanstack/react-query"
import {
  ArrowRightIcon,
  GlobeIcon,
  TerminalIcon,
  CableIcon,
  LockIcon,
  CheckIcon,
} from "lucide-react"
import { PageLayout } from "@/components/base/page-layout"
import { SetupSteps } from "@/components/base/setup-steps"
import { RequestError } from "@/components/base/request-error"
import { AgentCombobox } from "@/components/agent/agent-combobox"
import { FRPServerCombobox } from "@/components/frp/frp-server-combobox"
import { Button } from "@/components/ui/button"
import { agentListOptions } from "@/lib/query/agent"
import { frpServerListOptions } from "@/lib/query/frp-server"
import { readServicePreset } from "@/lib/connection-presets"
import { getReturnTarget } from "@/lib/return-path"
import { getAgentConnectionStatus } from "@/lib/agent-connection"
import { usePageVisible } from "@/lib/query/visibility"

const listQuery = { page: 1, pageSize: 100, keyword: "" } as const
const purposes = [
  {
    value: "web",
    title: "setup.webTitle",
    description: "setup.webHelp",
    Icon: GlobeIcon,
  },
  {
    value: "ssh",
    title: "setup.sshTitle",
    description: "setup.sshHelp",
    Icon: TerminalIcon,
  },
  {
    value: "tcp",
    title: "setup.tcpTitle",
    description: "setup.tcpHelp",
    Icon: CableIcon,
  },
  {
    value: "udp",
    title: "setup.udpTitle",
    description: "setup.udpHelp",
    Icon: CableIcon,
  },
  {
    value: "private",
    title: "setup.privateTitle",
    description: "setup.privateHelp",
    Icon: LockIcon,
  },
] as const

export function FRPPage() {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const visible = usePageVisible()
  const agents = useQuery({
    ...agentListOptions(listQuery),
    refetchInterval: visible ? 5000 : false,
  })
  const servers = useQuery(frpServerListOptions(listQuery))
  const preset = readServicePreset(params.get("preset")) ?? "web"
  const online = agents.isError
    ? []
    : (agents.data?.agents.filter(
        (agent) => getAgentConnectionStatus(agent).tone === "success"
      ) ?? [])
  const agentId =
    params.get("agentId") ??
    (agents.data &&
    agents.data.total === BigInt(agents.data.agents.length) &&
    online.length === 1
      ? online[0].agentId
      : "")
  const serverId =
    params.get("serverId") ??
    (!servers.isError && servers.data?.total === 1n
      ? (servers.data.servers[0]?.frpServerId ?? "")
      : "")
  const backTo = "/frp" + (params.size ? "?" + params : "")
  const serviceTo =
    "/services/create?" +
    new URLSearchParams({ preset, agentId, serverId, returnTo: backTo })
  function change(key: string, value: string) {
    const next = new URLSearchParams(params)
    next.set(key, value)
    setParams(next, { replace: true })
  }
  return (
    <PageLayout
      title={t("setup.frpTitle")}
      description={t("setup.frpDescription")}
      back={getReturnTarget(null, "/connections")}
    >
      <section className="flex flex-col gap-4 surface-panel p-4">
        <div>
          <h2 className="text-section">{t("setup.choosePurpose")}</h2>
          <p className="mt-1 text-body color-muted">{t("setup.purposeHelp")}</p>
        </div>
        <div
          role="group"
          aria-label={t("setup.choosePurpose")}
          className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3"
        >
          {purposes.map(({ value, title, description, Icon }) => (
            <button
              type="button"
              key={value}
              aria-pressed={preset === value}
              onClick={() => change("preset", value)}
              className={`flex min-w-0 items-start gap-3 rounded-lg border p-4 text-left transition-colors ${preset === value ? "border-primary bg-primary/5" : "border-border hover:bg-muted/40"}`}
            >
              <Icon
                aria-hidden
                className="mt-0.5 size-5 shrink-0 color-primary"
              />
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                <span className="text-section">{t(title)}</span>
                <span className="text-body color-muted">{t(description)}</span>
              </span>
              {preset === value && (
                <CheckIcon
                  aria-hidden
                  className="size-4 shrink-0 color-primary"
                />
              )}
            </button>
          ))}
        </div>
        <p className="text-body color-muted">
          {preset === "private" ? (
            t("connectionGuide.privateHelp")
          ) : (
            <>
              {t("setup.publicWarning")}{" "}
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 text-ui"
                onClick={() => change("preset", "private")}
              >
                {t("setup.privateTitle")}
              </Button>
            </>
          )}
        </p>
      </section>
      <SetupSteps
        label={t("setup.prerequisites")}
        steps={[
          {
            title: t("setup.connectDevice"),
            description: t("setup.connectDeviceHelp"),
            complete: online.length > 0,
            action: (
              <Link
                className="text-link"
                to={`/agents?dialog=create&returnTo=${encodeURIComponent(backTo)}`}
              >
                {t("setup.addDevice")}
              </Link>
            ),
          },
          {
            title: t("setup.prepareGateway"),
            description: t("setup.prepareGatewayHelp"),
            complete: !servers.isError && !!servers.data?.total,
            action: (
              <Link
                className="text-link"
                to={`/frp/servers/create?setup=guided&returnTo=${encodeURIComponent(backTo)}`}
              >
                {t("setup.addGateway")}
              </Link>
            ),
          },
          {
            title: t("setup.fillService"),
            description: t(
              preset === "private"
                ? "setup.privateHelp"
                : "setup.fillServiceHelp"
            ),
            action: (
              <Link className="text-link" to="/services">
                {t("connectionGuide.manageServices")}
              </Link>
            ),
          },
        ]}
      />
      {(agents.error || servers.error) && (
        <RequestError
          error={agents.error || servers.error}
          onRetry={() => {
            void agents.refetch()
            void servers.refetch()
          }}
        />
      )}
      <section className="flex flex-col gap-4 surface-panel p-4">
        <h2 className="text-section">{t("setup.chooseDevices")}</h2>
        <div className="grid items-start gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <AgentCombobox
              value={agentId}
              label={t("setup.serviceDevice")}
              onlineOnly
              onChange={(id) => change("agentId", id)}
            />
            <p className="text-ui color-muted">
              {t("setup.serviceDeviceHelp")}
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <FRPServerCombobox
              value={serverId}
              label={t("setup.publicGateway")}
              onChange={(id) => change("serverId", id)}
            />
            <p className="text-ui color-muted">
              {t("setup.publicGatewayHelp")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            nativeButton={false}
            render={<Link to={serviceTo} />}
            disabled={
              !agentId || !serverId || !!agents.error || !!servers.error
            }
          >
            {t("setup.startSetup")}
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
          {(!agentId || !serverId) && (
            <p className="text-ui color-muted">{t("setup.selectBoth")}</p>
          )}
        </div>
        <p className="text-ui color-muted">
          {t("setup.noServerHelp")}{" "}
          <Link className="text-link" to="/access">
            {t("setup.justRemote")}
          </Link>
        </p>
      </section>
      <div className="flex flex-wrap gap-4 text-ui">
        <Link className="text-link" to="/services">
          {t("connectionGuide.manageServices")}
        </Link>
        <Link className="text-link" to="/frp/servers">
          {t("connectionGuide.manageGateways")}
        </Link>
        <Link className="text-link" to="/frp/clients">
          {t("connectionGuide.manageConnectors")}
        </Link>
      </div>
    </PageLayout>
  )
}

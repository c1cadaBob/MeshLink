import { Link } from "react-router"
import { useTranslation } from "react-i18next"
import { PlusIcon } from "lucide-react"
import { PageLayout } from "@/components/base/page-layout"
import { ConnectionMethods } from "@/components/connections/methods"
import { Button } from "@/components/ui/button"

export function ConnectionsPage() {
  const { t } = useTranslation()
  return (
    <PageLayout
      title={t("connectionGuide.title")}
      description={t("connectionGuide.description")}
    >
      <ConnectionMethods />
      <section className="flex min-w-0 flex-wrap items-center justify-between gap-4 surface-panel p-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-section">{t("connectionGuide.devicesTitle")}</h2>
          <p className="text-body color-muted">
            {t("connectionGuide.devicesDescription")}
          </p>
        </div>
        <Button
          nativeButton={false}
          render={<Link to="/agents?dialog=create&returnTo=%2Fconnections" />}
        >
          <PlusIcon data-icon="inline-start" />
          {t("agent.create.action")}
        </Button>
      </section>
      <p className="text-ui color-muted">
        {t("connectionGuide.workerNote")}{" "}
        <Link to="/workers" className="text-link">
          {t("worker.title")}
        </Link>
      </p>
    </PageLayout>
  )
}

import { Link } from "react-router"
import { useTranslation } from "react-i18next"
import { ArrowUpRightIcon, PlusIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { NetworkOrbit } from "@/components/network-orbit"

export function OverviewHero() {
  const { t } = useTranslation()
  return (
    <section className="overview-hero">
      <div className="overview-hero-copy">
        <p className="hero-eyebrow text-ui">
          <span aria-hidden="true" />
          {t("design.controlPlane")}
        </p>
        <h2 className="text-display">
          {t("design.heroTitle")}
          <br />
          <span>{t("design.heroEmphasis")}</span>
        </h2>
        <p className="hero-description text-body">
          {t("design.heroDescription")}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            nativeButton={false}
            render={<Link to="/agents?dialog=create&returnTo=%2F" />}
          >
            <PlusIcon data-icon="inline-start" />
            {t("agent.create.action")}
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link to="/connections" />}
          >
            {t("connectionGuide.title")}
            <ArrowUpRightIcon data-icon="inline-end" />
          </Button>
        </div>
        <div
          className="hero-capabilities text-caption"
          aria-label={t("design.capabilities")}
        >
          <span>FRP</span>
          <i aria-hidden="true" />
          <span>WireGuard</span>
          <i aria-hidden="true" />
          <span>Workers</span>
        </div>
      </div>
      <div className="overview-hero-art">
        <NetworkOrbit />
        <span className="orbit-caption text-caption">
          {t("design.orbitCaption")}
        </span>
      </div>
    </section>
  )
}

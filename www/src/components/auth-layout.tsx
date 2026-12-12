import type { ReactNode } from "react"
import { useEffect } from "react"
import { APP_NAME } from "@/lib/brand"
import { BrandLogo } from "@/components/brand-logo"
import { LanguageSwitcher } from "@/components/language-switcher"
import { ThemeToggle } from "@/components/theme-toggle"
import { NetworkOrbit } from "@/components/network-orbit"
import { useTranslation } from "react-i18next"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

export function AuthLayout({
  title,
  description,
  children,
}: {
  title: string
  description: string
  children: ReactNode
}) {
  const { t } = useTranslation()
  useEffect(() => {
    document.title = title + " · " + APP_NAME
  }, [title])
  return (
    <main className="auth-layout min-h-svh">
      <section className="auth-brand">
        <div className="auth-brand-name flex items-center gap-3">
          <BrandLogo className="size-8" />
          <span className="text-section">{APP_NAME}</span>
        </div>
        <div className="auth-brand-copy">
          <p className="hero-eyebrow text-ui">{t("design.controlPlane")}</p>
          <h2 className="text-display">
            {t("design.heroTitle")}
            <br />
            <span>{t("design.heroEmphasis")}</span>
          </h2>
          <p className="text-body">{t("design.heroDescription")}</p>
        </div>
        <NetworkOrbit className="auth-orbit" />
        <p className="auth-brand-footer text-caption">
          FRP · WIREGUARD · WORKERS
        </p>
      </section>
      <div className="auth-form-region">
        <div className="auth-preferences flex items-center gap-2">
          <ThemeToggle />
          <LanguageSwitcher />
        </div>
        <Card className="auth-form-card w-full max-w-96">
          <CardHeader>
            <div className="flex items-start justify-between gap-2">
              <CardTitle className="text-title">
                <h1 className="flex items-center gap-2 text-title">
                  <BrandLogo className="size-6" />
                  {title}
                </h1>
              </CardTitle>
            </div>
            <CardDescription className="text-ui">{description}</CardDescription>
          </CardHeader>
          <CardContent className="text-body">{children}</CardContent>
        </Card>
        <p className="auth-form-footer text-caption color-muted">
          {t("design.console")}
        </p>
      </div>
    </main>
  )
}

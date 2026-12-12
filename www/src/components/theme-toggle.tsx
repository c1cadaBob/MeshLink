import { useStore } from "@nanostores/react"
import { MoonIcon, SunIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { $appearance, setAppearance } from "@/lib/appearance/preferences"

export function ThemeToggle() {
  const { t } = useTranslation()
  const appearance = useStore($appearance)
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={t("design.toggleTheme")}
      title={t("design.toggleTheme")}
      onClick={() =>
        setAppearance({
          ...appearance,
          mode: document.documentElement.classList.contains("dark")
            ? "light"
            : "dark",
        })
      }
    >
      <SunIcon className="hidden dark:block" />
      <MoonIcon className="dark:hidden" />
    </Button>
  )
}

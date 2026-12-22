import { useId } from "react"
import { useTranslation } from "react-i18next"
import { Field, FieldLabel, FieldDescription } from "@/components/ui/field"
import { Switch } from "@/components/ui/switch"

export function XTCPFallbackField({
  checked,
  disabled,
  onChange,
  visitor = false,
  custom = false,
}: {
  checked: boolean
  disabled: boolean
  onChange(enabled: boolean): void
  visitor?: boolean
  custom?: boolean
}) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <Field>
      <div className="flex items-center justify-between gap-3">
        <FieldLabel className="text-ui" htmlFor={id}>
          {t("service.xtcpFallback")}
        </FieldLabel>
        <Switch
          id={id}
          checked={checked}
          disabled={disabled || custom}
          onCheckedChange={onChange}
          aria-describedby={id + "-help"}
        />
      </div>
      <FieldDescription id={id + "-help"} className="text-ui">
        {t(
          custom
            ? "connector.xtcpCustomFallback"
            : visitor
              ? "connector.xtcpFallbackHint"
              : "service.xtcpFallbackHint"
        )}
      </FieldDescription>
    </Field>
  )
}

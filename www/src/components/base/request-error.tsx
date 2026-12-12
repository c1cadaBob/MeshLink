import { AlertCircleIcon } from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  ApiError,
  getRequestErrorDetail,
  getRequestErrorMessage,
} from "@/lib/api/request"
import { CopyButton } from "@/components/base/copy-button"
import { useTranslation } from "react-i18next"
import type { ReactNode } from "react"

export function RequestError({
  error,
  onRetry,
  title,
  message: providedMessage,
  children,
}: {
  error: unknown
  onRetry?: () => void
  title?: string
  message?: string
  children?: ReactNode
}) {
  const { t } = useTranslation()
  const message = providedMessage ?? getRequestErrorMessage(error, t)
  const detail =
    getRequestErrorDetail(error) ??
    (providedMessage &&
    error instanceof Error &&
    error.message !== providedMessage
      ? error.message
      : undefined)
  const ids =
    error instanceof ApiError
      ? [
          ["Trace ID", error.traceId],
          ["Request ID", error.requestId],
        ]
      : []
  return (
    <Alert variant="destructive">
      <AlertCircleIcon />
      <AlertTitle className="text-section">
        {title ?? t("common.errors.title")}
      </AlertTitle>
      <AlertDescription className="flex flex-col gap-2 text-ui">
        <p className="text-ui wrap-anywhere">{message}</p>
        {children}
        {detail && (
          <details className="min-w-0 text-ui color-muted">
            <summary className="w-fit cursor-pointer">
              {t("common.errors.detail")}
            </summary>
            <p className="mt-2 text-ui wrap-anywhere">{detail}</p>
          </details>
        )}
        {ids.map(
          ([label, value]) =>
            value && (
              <div key={label} className="flex flex-wrap items-center gap-2">
                <span className="text-ui wrap-anywhere">
                  {label}：{value}
                </span>
                <CopyButton
                  value={value}
                  label={t("common.actions.copyLabel", { label })}
                />
              </div>
            )
        )}
        {onRetry && (
          <Button variant="outline" className="self-start" onClick={onRetry}>
            {t("common.actions.retry")}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}

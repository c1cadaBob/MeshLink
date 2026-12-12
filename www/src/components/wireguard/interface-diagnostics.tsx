import { Link } from "react-router"
import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { AlertCircleIcon, SearchIcon, WrenchIcon } from "lucide-react"
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { RequestError } from "@/components/base/request-error"
import { RuntimeGraphField } from "@/components/base/runtime-graph"
import { CopyButton } from "@/components/base/copy-button"
import { CodeBlock } from "@/components/base/code-block"
import { ApiError } from "@/lib/api/request"
import {
  wireGuardErrorAdvice,
  type InterfaceConflict,
} from "@/lib/wireguard-diagnostics"

export function InterfaceConflicts({
  conflicts,
  nodeName,
  suggestion,
  onEdit,
  onSuggest,
}: {
  conflicts: readonly InterfaceConflict[]
  nodeName: string
  suggestion?: { port?: number; interfaceName: string }
  onEdit(): void
  onSuggest?(): void
}) {
  const { t } = useTranslation()
  return (
    <Alert variant="destructive" data-wg-conflicts>
      <AlertCircleIcon />
      <AlertTitle className="text-section">
        {t(
          conflicts.some((c) => c.port)
            ? "wgErrors.portConflict"
            : "wgErrors.nameConflict"
        )}
      </AlertTitle>
      <AlertDescription className="flex min-w-0 flex-col gap-3 text-ui">
        <p>{t("wgErrors.conflictIntro", { node: nodeName })}</p>
        <div className="grid min-w-0 gap-3">
          {conflicts.map((conflict, index) => (
            <div
              key={index}
              className="flex min-w-0 flex-col gap-2 rounded-lg border p-3 text-table"
            >
              <RuntimeGraphField label={t("wgErrors.conflictField")}>
                {t(
                  conflict.field === "listenPort"
                    ? "wg.listenPort"
                    : conflict.field === "wsListenPort"
                      ? "wg.wsListenPort"
                      : "wg.interfaceName"
                )}
                {conflict.port
                  ? ` · ${conflict.protocol} ${conflict.port}`
                  : ""}
              </RuntimeGraphField>
              <RuntimeGraphField label={t("wgErrors.occupiedBy")}>
                {conflict.resourceUuid ? (
                  <Link
                    className="text-link"
                    to={`/wireguard/interfaces/detail?id=${encodeURIComponent(conflict.resourceUuid)}`}
                  >
                    {conflict.displayName || conflict.interfaceName}
                    {conflict.displayName && conflict.interfaceName
                      ? ` (${conflict.interfaceName})`
                      : ""}
                  </Link>
                ) : (
                  t("wgErrors.ownerUnknown")
                )}
              </RuntimeGraphField>
            </div>
          ))}
        </div>
        <p>
          {t(
            conflicts.some((c) => c.port)
              ? "wgErrors.portHelp"
              : "wgErrors.nameHelp"
          )}
        </p>
        {conflicts.some((c) => c.port) && <p>{t("wgErrors.wsFollows")}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={onEdit}>
            <WrenchIcon data-icon="inline-start" />
            {t("wgErrors.editFields")}
          </Button>
          {onSuggest && suggestion?.port && (
            <Button type="button" variant="outline" onClick={onSuggest}>
              {t("wgErrors.useSuggestion", {
                values: [
                  conflicts.some((c) => c.field === "interfaceName")
                    ? suggestion.interfaceName
                    : "",
                  conflicts.some((c) => c.port) ? String(suggestion.port) : "",
                ]
                  .filter(Boolean)
                  .join(" / "),
              })}
            </Button>
          )}
        </div>
        {onSuggest && (
          <p className="color-muted">{t("wgErrors.suggestionScope")}</p>
        )}
      </AlertDescription>
    </Alert>
  )
}

export function WireGuardRequestError({
  error,
  children,
  onRetry,
}: {
  error: unknown
  children?: ReactNode
  onRetry?: () => void
}) {
  const { t } = useTranslation()
  const advice = wireGuardErrorAdvice(error)
  return (
    <RequestError
      error={error}
      onRetry={onRetry}
      title={advice ? t(advice.title) : undefined}
      message={advice ? t(advice.help) : undefined}
    >
      {children}
      {advice && "command" in advice && advice.command && (
        <CodeBlock
          value={advice.command}
          label={t("wgErrors.checkOnNode")}
          copyLabel={t("common.actions.copy")}
        />
      )}
      {error instanceof ApiError && (
        <div className="flex flex-wrap items-center gap-2 text-ui color-muted">
          <SearchIcon aria-hidden className="size-4" />
          <span>
            {t("wgErrors.technicalCode", {
              code: error.code ?? "—",
              status: error.httpStatus ?? "—",
            })}
          </span>
          <CopyButton
            label={t("wgErrors.copyDiagnostics")}
            value={[
              advice ? t(advice.title) : t("common.errors.title"),
              error.message,
              ...(error.diagnostic ? [JSON.stringify(error.diagnostic)] : []),
              `HTTP: ${error.httpStatus ?? "—"}; code: ${error.code ?? "—"}`,
              `Trace ID: ${error.traceId ?? "—"}`,
              `Request ID: ${error.requestId ?? "—"}`,
            ].join("\n")}
          />
        </div>
      )}
    </RequestError>
  )
}

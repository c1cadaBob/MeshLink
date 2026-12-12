import { useTranslation } from "react-i18next"
import type { WireGuardConfig } from "@/lib/pb/types_wg"
import { useInterfaceRuntime } from "@/lib/query/wireguard"
import {
  wireGuardAccessIssue,
  wireGuardUDPAddress,
} from "@/lib/wireguard-setup"
import { RequestError } from "@/components/base/request-error"
import { WireGuardRequestError } from "./interface-diagnostics"
import { Button } from "@/components/ui/button"
import { RefreshCwIcon, CircleCheckIcon, CircleDashedIcon } from "lucide-react"

export function AccessPointCheck({ config }: { config?: WireGuardConfig }) {
  const { t } = useTranslation()
  const state = useInterfaceRuntime(config, !!config, true)
  const issue = wireGuardAccessIssue(
    config,
    state.connection,
    state.runtime.data,
    !!state.agentError || !!state.runtime.error
  )
  return (
    <div
      className="flex min-w-0 flex-col gap-3 rounded-lg border bg-muted/20 p-3"
      aria-live="polite"
      data-access-ready={!issue}
    >
      <div className="flex items-start gap-2 text-body">
        {issue ? (
          <CircleDashedIcon
            aria-hidden
            className="mt-0.5 size-4 shrink-0 color-muted"
          />
        ) : (
          <CircleCheckIcon
            aria-hidden
            className="mt-0.5 size-4 shrink-0 color-success"
          />
        )}
        <p>{t(issue ?? "wgSetup.entryReady")}</p>
      </div>
      {config && (
        <p className="text-ui wrap-anywhere color-muted">
          {wireGuardUDPAddress(config)}
        </p>
      )}
      {state.runtime.data?.relayIncapableReason && issue && (
        <p className="text-ui wrap-anywhere color-muted">
          {state.runtime.data.relayIncapableReason}
        </p>
      )}
      {!!state.agentError && (
        <RequestError error={state.agentError} onRetry={state.refetchAgent} />
      )}
      {!!state.runtime.error && !state.nodeOffline && (
        <WireGuardRequestError
          error={state.runtime.error}
          onRetry={() => void state.runtime.refetch()}
        />
      )}
      {config && (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          disabled={state.runtime.isFetching}
          onClick={() => {
            state.refetchAgent()
            if (state.connection?.online) void state.runtime.refetch()
          }}
        >
          <RefreshCwIcon data-icon="inline-start" />
          {t("wgSetup.recheck")}
        </Button>
      )}
    </div>
  )
}

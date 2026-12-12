import { useState } from "react"
import { Link } from "react-router"
import { useTranslation } from "react-i18next"
import { useQuery, useMutation } from "@tanstack/react-query"
import { PageLayout } from "@/components/base/page-layout"
import { CodeBlock } from "@/components/base/code-block"
import { FormInput } from "@/components/base/form-input"
import { RequestError } from "@/components/base/request-error"
import { AgentCombobox } from "@/components/agent/agent-combobox"
import { Button } from "@/components/ui/button"
import { signToken } from "@/lib/api/user"
import { SignTokenRequest } from "@/lib/pb/api_auth"
import { platformOptions } from "@/lib/query/platform"
import { quoteAgentShellArg } from "@/lib/agent-deploy"
import { $session, isSessionCurrent } from "@/lib/api/session"
import { getReturnTarget } from "@/lib/return-path"
import { useMountedRef } from "@/hooks/use-mounted-ref"
import { notifyFailure } from "@/lib/notify"

export function AccessPage() {
  const { t } = useTranslation()
  const [agentId, setAgentId] = useState("")
  const [target, setTarget] = useState("127.0.0.1:22")
  const [listen, setListen] = useState("127.0.0.1:2222")
  const [generated, setGenerated] = useState<{
    command: string
    masked: string
  }>()
  const platform = useQuery(platformOptions)
  const mutation = useMutation({
    mutationFn: (request: SignTokenRequest) => signToken(request),
  })
  const mounted = useMountedRef()
  const [failure, setFailure] = useState<unknown>()
  const targetInvalid =
    !/^(?:\[[^\]]+\]|[^\s/:]+):([1-9]\d{0,4})$/.test(target) ||
    Number(target.split(":").at(-1)) > 65535
  const listenInvalid =
    !/^127\.0\.0\.1:([1-9]\d{0,4})$/.test(listen) ||
    Number(listen.split(":").at(-1)) > 65535
  const invalid = targetInvalid || listenInvalid
  async function generate(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!agentId || invalid || !platform.data || mutation.isPending) return
    const origin = $session.get()
    setFailure(undefined)
    try {
      const response = await mutation.mutateAsync(
        SignTokenRequest.create({
          expiresIn: 3600n,
          permissions: [
            { method: "GET", path: `^/api/v2/agent/${agentId}/tunnel/dial$` },
          ],
        })
      )
      if (!mounted.current || !isSessionCurrent(origin) || !response.token)
        return
      const command = (token: string) =>
        [
          "frp-panel",
          "dial",
          quoteAgentShellArg(agentId, false),
          "--api",
          quoteAgentShellArg(platform.data.agentApiUrl, false),
          "--target",
          quoteAgentShellArg(target, false),
          "--listen",
          quoteAgentShellArg(listen, false),
          "--token",
          quoteAgentShellArg(token, false),
        ].join(" ")
      setGenerated({
        command: command(response.token),
        masked: command("••••••••"),
      })
    } catch (error) {
      if (mounted.current) setFailure(error)
      else notifyFailure(error, t)
    }
  }
  return (
    <PageLayout
      title={t("connectionGuide.accessTitle")}
      description={t("connectionGuide.accessDescription")}
      back={getReturnTarget(null, "/connections")}
    >
      <div className="flex min-w-0 flex-col gap-2 surface-panel p-4">
        <h2 className="text-section">
          {t("connectionGuide.accessPrerequisite")}
        </h2>
        <p className="text-ui color-muted">
          {t("connectionGuide.accessPrerequisiteHelp")}
        </p>
        <Link className="w-fit text-ui text-link" to="/agents">
          {t("agent.title")}
        </Link>
      </div>
      <AgentCombobox
        value={agentId}
        disabled={mutation.isPending}
        onChange={(id) => {
          setAgentId(id)
          setGenerated(undefined)
        }}
        onlineOnly
        label={t("connectionGuide.targetDevice")}
      />
      <section className="flex min-w-0 flex-col gap-3 surface-panel p-4">
        <h2 className="text-section">{t("connectionGuide.terminalTitle")}</h2>
        <p className="text-ui color-muted">
          {t("connectionGuide.terminalHelp")}
        </p>
        <Button
          className="self-start"
          disabled={!agentId}
          nativeButton={false}
          render={
            <Link
              to={`/debug?agentId=${encodeURIComponent(agentId)}&type=terminal`}
            />
          }
        >
          {t("connectionGuide.openTerminal")}
        </Button>
      </section>
      <form
        onSubmit={(event) => void generate(event)}
        className="flex min-w-0 flex-col gap-4 surface-panel p-4"
      >
        <div>
          <h2 className="text-section">{t("connectionGuide.dialTitle")}</h2>
          <p className="mt-1 text-ui color-muted">
            {t("connectionGuide.dialHelp")}
          </p>
        </div>
        <div className="grid items-start gap-4 md:grid-cols-2">
          <FormInput
            id="dial-target"
            label={t("connectionGuide.dialTarget")}
            value={target}
            error={targetInvalid ? t("connectionGuide.dialInvalid") : undefined}
            aria-invalid={targetInvalid}
            disabled={mutation.isPending}
            onChange={(event) => {
              setTarget(event.target.value)
              setGenerated(undefined)
            }}
            required
          />
          <FormInput
            id="dial-listen"
            label={t("connectionGuide.dialListen")}
            value={listen}
            error={listenInvalid ? t("connectionGuide.dialInvalid") : undefined}
            aria-invalid={listenInvalid}
            disabled={mutation.isPending}
            onChange={(event) => {
              setListen(event.target.value)
              setGenerated(undefined)
            }}
            required
          />
        </div>
        {(failure || platform.error) && (
          <RequestError error={failure || platform.error} />
        )}
        <Button
          className="self-start"
          disabled={!agentId || invalid || !platform.data || mutation.isPending}
          type="submit"
        >
          {t("connectionGuide.generateDial")}
        </Button>
        {generated && (
          <CodeBlock
            value={generated.command}
            displayValue={generated.masked}
            label={t("connectionGuide.dialCommand")}
            description={t("connectionGuide.tokenExpiry")}
            copyLabel={t("common.actions.copy")}
          />
        )}
      </form>
    </PageLayout>
  )
}

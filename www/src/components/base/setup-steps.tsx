import type { ReactNode } from "react"
import { CheckIcon } from "lucide-react"

export function SetupSteps({
  label,
  steps,
}: {
  label: string
  steps: {
    title: string
    description: string
    complete?: boolean
    action?: ReactNode
  }[]
}) {
  return (
    <ol
      aria-label={label}
      className="grid min-w-0 gap-4 surface-panel p-4 lg:grid-cols-3"
    >
      {steps.map((step, index) => (
        <li key={step.title} className="flex min-w-0 items-start gap-3">
          <span
            aria-hidden="true"
            className={`flex size-7 shrink-0 items-center justify-center rounded-full border text-ui ${step.complete ? "border-success/30 bg-success/10 color-success" : "border-border bg-muted color-muted"}`}
          >
            {step.complete ? <CheckIcon className="size-4" /> : index + 1}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <h3 className="text-section">{step.title}</h3>
            <p className="text-body color-muted">{step.description}</p>
            {step.action && <div className="text-ui">{step.action}</div>}
          </div>
        </li>
      ))}
    </ol>
  )
}

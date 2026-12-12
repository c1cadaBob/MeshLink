import { Link } from "react-router"
import { useTranslation } from "react-i18next"
import { SmartphoneIcon, LaptopIcon, NetworkIcon, PlusIcon } from "lucide-react"
import { SetupSteps } from "@/components/base/setup-steps"
import { Button } from "@/components/ui/button"
import type { WireGuardConfig } from "@/lib/pb/types_wg"
import { wireGuardUDPAddress } from "@/lib/wireguard-setup"

export function WireGuardSetupGuide({
  id,
  members,
}: {
  id: string
  members: WireGuardConfig[]
}) {
  const { t } = useTranslation()
  const backTo = `/wireguard/networks/detail?id=${encodeURIComponent(id)}&tab=interfaces`
  const createTo = `/wireguard/interfaces/create?networkId=${encodeURIComponent(id)}&returnTo=${encodeURIComponent(backTo)}`
  const entries = members.filter(
    (member) => member.memberKind !== "external" && wireGuardUDPAddress(member)
  )
  return (
    <section
      className="flex min-w-0 flex-col gap-4"
      aria-label={t("wgSetup.networkGuide")}
    >
      <SetupSteps
        label={t("connectionGuide.wgSteps")}
        steps={[
          {
            title: t("connectionGuide.wgEntryStep"),
            description: t("wgSetup.entryStepHelp"),
            complete: !!entries.length,
            action: (
              <Link
                className="text-link"
                to={
                  entries.length === 1
                    ? `/wireguard/interfaces/detail?id=${encodeURIComponent(entries[0].uuid)}&setup=entry&returnTo=${encodeURIComponent(backTo)}`
                    : createTo + "&setupRole=entry"
                }
              >
                {t(
                  entries.length === 1
                    ? "wgSetup.checkEntry"
                    : "connectionGuide.addEntry"
                )}
              </Link>
            ),
          },
          {
            title: t("connectionGuide.wgDeviceStep"),
            description: t("wgSetup.deviceStepHelp"),
            complete:
              members.some((member) => member.memberKind === "external") ||
              members.length >= 2,
            action: (
              <Link className="text-link" to={createTo + "&setupRole=mobile"}>
                {t("wgSetup.addMobile")}
              </Link>
            ),
          },
          {
            title: t("connectionGuide.wgCheckStep"),
            description: t("connectionGuide.wgCheckHelp"),
            action: (
              <Link
                className="text-link"
                to={`/wireguard/networks/detail?id=${encodeURIComponent(id)}&tab=connections`}
              >
                {t("wg.connections")}
              </Link>
            ),
          },
        ]}
      />
      <div className="flex min-w-0 flex-col gap-3 surface-panel p-4">
        <div>
          <h2 className="text-section">{t("wgSetup.addDevice")}</h2>
          <p className="mt-2 text-body color-muted">
            {t("wgSetup.deviceStepHelp")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            nativeButton={false}
            render={<Link to={createTo + "&setupRole=mobile"} />}
          >
            <PlusIcon data-icon="inline-start" />
            <SmartphoneIcon />
            {t("wgSetup.addMobile")}
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link to={createTo + "&setupRole=computer"} />}
          >
            <PlusIcon data-icon="inline-start" />
            <LaptopIcon />
            {t("wgSetup.addComputer")}
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link to={createTo + "&setupRole=managed"} />}
          >
            <PlusIcon data-icon="inline-start" />
            <NetworkIcon />
            {t("wgSetup.addManaged")}
          </Button>
        </div>
        <p className="text-ui color-muted">{t("wgSetup.networkTip")}</p>
      </div>
    </section>
  )
}

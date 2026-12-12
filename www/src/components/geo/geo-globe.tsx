import { useEffect, useEffectEvent, useMemo, useRef } from "react"
import { useTranslation } from "react-i18next"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { RuntimeGraphField } from "@/components/base/runtime-graph"
import { globeLocation } from "@/lib/geo/globe-geometry"
import type { GeoMapEdge, GeoMapNode } from "@/lib/geo/geo-layout"
import { GeoSource } from "@/lib/pb/common"
import { cn } from "@/lib/utils"
import { GlobeScene, type GlobeEmphasis } from "./globe-scene"
import type { GeoNodeLabels } from "./geo-node"

export type GlobeHandle = Pick<GlobeScene, "zoom" | "reset">

type Props = {
  nodes: readonly GeoMapNode[]
  edges: readonly GeoMapEdge[]
  labels: GeoNodeLabels
  controlsRef: React.RefObject<GlobeHandle | null>
  rotate: boolean
  focus: boolean
  emphasis: GlobeEmphasis
  onNodeSelect?: (id: string) => void
  onEdgeSelect?: (id: string | undefined) => void
  onHover: (id: string, open: boolean) => void
  onUnavailable: () => void
  onZoomChange: (zoom: number) => void
}

export function GeoGlobe({
  nodes,
  edges,
  labels,
  controlsRef,
  rotate,
  focus,
  emphasis,
  onNodeSelect,
  onEdgeSelect,
  onHover,
  onUnavailable,
  onZoomChange,
}: Props) {
  const { t } = useTranslation()
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<GlobeScene | null>(null)
  const markers = useRef(new Map<string, HTMLElement>())
  const unavailable = useEffectEvent(onUnavailable)
  const zoomChanged = useEffectEvent(onZoomChange)
  const groups = useMemo(
    () => ({
      located: nodes.filter((node) => globeLocation(node)),
      lan: nodes.filter(
        (node) =>
          !globeLocation(node) && node.location?.source === GeoSource.LAN
      ),
      unlocated: nodes.filter(
        (node) =>
          !globeLocation(node) && node.location?.source !== GeoSource.LAN
      ),
    }),
    [nodes]
  )

  useEffect(() => {
    let instance: GlobeScene
    try {
      instance = new GlobeScene(
        host.current!,
        () => unavailable(),
        (zoom) => zoomChanged(zoom)
      )
    } catch {
      unavailable()
      return
    }
    scene.current = instance
    controlsRef.current = instance
    return () => {
      instance.dispose()
      scene.current = null
      controlsRef.current = null
    }
  }, [controlsRef])
  useEffect(() => {
    scene.current?.setData(nodes, edges, markers.current, onEdgeSelect)
  }, [nodes, edges, onEdgeSelect])
  useEffect(() => {
    scene.current?.setEmphasis(emphasis)
  }, [emphasis])
  useEffect(() => {
    scene.current?.setRotation(rotate)
  }, [rotate])
  useEffect(() => {
    scene.current?.reset(focus)
  }, [focus])

  return (
    <div className="geo-globe-layout h-full min-w-0">
      <div
        ref={host}
        className="geo-globe-stage relative min-h-0 outline-offset-[-3px] focus-visible:outline-2 focus-visible:outline-ring"
        tabIndex={0}
        role="group"
        aria-label={t("geo.globeControls")}
      >
        <div className="geo-globe-markers pointer-events-none absolute inset-0">
          {groups.located.map((node) => (
            <div
              key={node.id}
              hidden
              className="geo-globe-marker absolute top-0 left-0"
              ref={(element) => {
                if (element) markers.current.set(node.id, element)
                else markers.current.delete(node.id)
              }}
            >
              <GlobeNode
                node={node}
                labels={labels}
                selected={
                  emphasis.nodeId === node.id ||
                  !!emphasis.path?.includes(node.id)
                }
                onSelect={onNodeSelect}
                onHover={onHover}
              />
            </div>
          ))}
        </div>
        <div
          className="geo-globe-hint pointer-events-none absolute top-3 left-3 text-caption color-muted"
          aria-hidden
        >
          {t("geo.globeHint")}
        </div>
      </div>
      {(groups.lan.length > 0 || groups.unlocated.length > 0) && (
        <div className="geo-globe-docks flex max-h-28 min-w-0 flex-wrap gap-x-5 gap-y-2 overflow-y-auto border-t border-border/60 px-3 py-2">
          {(["lan", "unlocated"] as const).map(
            (kind) =>
              groups[kind].length > 0 && (
                <section
                  key={kind}
                  className="min-w-0"
                  aria-label={labels[kind]}
                >
                  <h4 className="mb-1.5 text-caption color-muted">
                    {labels[kind]} · {groups[kind].length}
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    {groups[kind].map((node) => (
                      <GlobeNode
                        key={node.id}
                        node={node}
                        labels={labels}
                        dock
                        selected={emphasis.nodeId === node.id}
                        onSelect={onNodeSelect}
                        onHover={onHover}
                      />
                    ))}
                  </div>
                </section>
              )
          )}
          {edges
            .filter(
              (edge) =>
                !globeLocation(
                  nodes.find((node) => node.id === edge.source) ?? {
                    id: "",
                    label: "",
                    status: "unknown",
                  }
                ) ||
                !globeLocation(
                  nodes.find((node) => node.id === edge.target) ?? {
                    id: "",
                    label: "",
                    status: "unknown",
                  }
                )
            )
            .map((edge) => (
              <div key={edge.id} className="self-end text-ui color-muted">
                {onEdgeSelect ? (
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => onEdgeSelect(edge.id)}
                  >
                    {nodes.find((n) => n.id === edge.source)?.label} ↔{" "}
                    {nodes.find((n) => n.id === edge.target)?.label}
                  </button>
                ) : (
                  <span>
                    {nodes.find((n) => n.id === edge.source)?.label} ↔{" "}
                    {nodes.find((n) => n.id === edge.target)?.label}
                  </span>
                )}
              </div>
            ))}
        </div>
      )}
      <div className="geo-globe-legend flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border/60 px-3 py-2 text-caption color-muted">
        <div className="flex flex-wrap items-center gap-3">
          {(["online", "offline", "unknown"] as const)
            .filter((status) =>
              nodes.some(
                (node) => node.kind !== "master" && node.status === status
              )
            )
            .map((status) => (
              <span key={status} className="inline-flex items-center gap-1.5">
                <i
                  aria-hidden
                  className={cn(
                    "geo-globe-status size-1.5 rounded-full",
                    `geo-status-${status}`
                  )}
                />
                {labels[status]}
              </span>
            ))}
        </div>
        <Tooltip>
          <TooltipTrigger className="text-caption text-help">
            {t("geo.connectionModel")}
          </TooltipTrigger>
          <TooltipContent className="max-w-72 text-ui">
            {t("geo.connectionModelHelp")}
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  )
}

function GlobeNode({
  node,
  labels,
  selected,
  dock,
  onSelect,
  onHover,
}: {
  node: GeoMapNode
  labels: GeoNodeLabels
  selected: boolean
  dock?: boolean
  onSelect?: (id: string) => void
  onHover: (id: string, open: boolean) => void
}) {
  const location =
    node.locationLabel ??
    (globeLocation(node)
      ? [node.location?.city, node.location?.country].filter(Boolean).join(", ")
      : node.location?.source === GeoSource.LAN
        ? labels.lan
        : labels.unlocated)
  const master = node.kind === "master"
  return (
    <Tooltip onOpenChange={(open) => onHover(node.id, open)}>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={() => !master && onSelect?.(node.id)}
            className={cn(
              "geo-globe-node pointer-events-auto relative text-ui",
              dock && "geo-globe-dock-node",
              master ? "geo-status-master" : `geo-status-${node.status}`
            )}
            aria-label={[node.label, !master && labels[node.status], location]
              .filter(Boolean)
              .join(" · ")}
            aria-pressed={onSelect && !master ? selected : undefined}
            data-selected={selected}
            data-master={master}
          />
        }
      >
        <span className="geo-globe-beacon" aria-hidden>
          <span />
        </span>
        <span className={cn("geo-globe-label", dock && "geo-globe-dock-label")}>
          {node.label}
        </span>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        sideOffset={8}
        className="geo-node-tooltip w-72 max-w-[calc(100vw-2rem)] text-ui"
      >
        <div className="mb-2 font-medium wrap-anywhere">{node.label}</div>
        {!master && (
          <RuntimeGraphField label={labels.status}>
            {labels[node.status]}
          </RuntimeGraphField>
        )}
        {node.version && (
          <RuntimeGraphField label={labels.version}>
            {node.version}
          </RuntimeGraphField>
        )}
        {location && (
          <RuntimeGraphField label={labels.location}>
            {location}
          </RuntimeGraphField>
        )}
        {node.interfaceName && (
          <RuntimeGraphField label={labels.interfaceName}>
            {node.interfaceName}
          </RuntimeGraphField>
        )}
        {node.ip && (
          <RuntimeGraphField label={labels.ip}>
            <span className="font-mono wrap-anywhere">{node.ip}</span>
          </RuntimeGraphField>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

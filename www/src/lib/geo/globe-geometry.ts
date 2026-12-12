import { GeoSource } from "../pb/common"
import type { GeoMapNode } from "./geo-layout"

export type GlobePoint = [number, number, number]
const radians = Math.PI / 180

export function globeAngularDistance(
  start: GlobePoint,
  end: GlobePoint
): number {
  const ar = Math.hypot(...start),
    br = Math.hypot(...end)
  const a = start.map((value) => value / ar) as GlobePoint
  const b = end.map((value) => value / br) as GlobePoint
  const cross = Math.hypot(
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  )
  return Math.atan2(
    cross,
    a.reduce((sum, value, index) => sum + value * b[index], 0)
  )
}

// A shared GeoIP coordinate cannot define a geographic flight path.
// Nearby endpoints use the visible markers so collision offsets remain connected.
export function isLocalGlobeLink(start: GlobePoint, end: GlobePoint): boolean {
  return globeAngularDistance(start, end) < 0.005
}

export function globeLocation(node: GeoMapNode): [number, number] | undefined {
  const location = node.location
  if (
    location?.source !== GeoSource.GEOIP ||
    !Number.isFinite(location.latitude) ||
    !Number.isFinite(location.longitude) ||
    Math.abs(location.latitude) > 90 ||
    Math.abs(location.longitude) > 180
  )
    return
  return [location.longitude, location.latitude]
}

export function globePoint(
  longitude: number,
  latitude: number,
  radius = 1
): GlobePoint {
  const lon = longitude * radians
  const lat = latitude * radians
  return [
    radius * Math.cos(lat) * Math.sin(lon),
    radius * Math.sin(lat),
    radius * Math.cos(lat) * Math.cos(lon),
  ]
}

// Great-circle interpolation with a deterministic tangent at antipodes.
// Coincident endpoints have no geographic arc. The renderer connects their labels.
export function globeArc(
  start: GlobePoint,
  end: GlobePoint,
  parallel = 0
): GlobePoint[] {
  const radius = (Math.hypot(...start) + Math.hypot(...end)) / 2
  const a = start.map((v) => v / Math.hypot(...start)) as GlobePoint
  const b = end.map((v) => v / Math.hypot(...end)) as GlobePoint
  const cosine = Math.max(
    -1,
    Math.min(
      1,
      a.reduce((sum, v, i) => sum + v * b[i], 0)
    )
  )
  const angle = globeAngularDistance(start, end)
  if (angle < 1e-10) return []
  let tangent = b.map((v, i) => v - a[i] * cosine) as GlobePoint
  let length = Math.hypot(...tangent)
  if (length < 1e-8) {
    const reference: GlobePoint = Math.abs(a[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    const dot = reference.reduce((sum, v, i) => sum + v * a[i], 0)
    tangent = reference.map((v, i) => v - a[i] * dot) as GlobePoint
    length = Math.hypot(...tangent)
  }
  tangent = tangent.map((v) => v / length) as GlobePoint
  const normal: GlobePoint = [
    a[1] * tangent[2] - a[2] * tangent[1],
    a[2] * tangent[0] - a[0] * tangent[2],
    a[0] * tangent[1] - a[1] * tangent[0],
  ]
  const lift =
    Math.min(0.48, angle * 0.24) + Math.min(1, angle / 0.1) * parallel * 0.035
  return Array.from({ length: 97 }, (_, i): GlobePoint => {
    if (i === 0) return [...start]
    if (i === 96) return [...end]
    const t = i / 96
    const sin = Math.sin(Math.PI * t)
    const r = radius + lift * sin
    return a.map(
      (v, j) =>
        r * (v * Math.cos(angle * t) + tangent[j] * Math.sin(angle * t)) +
        normal[j] * sin * Math.min(1, angle / 0.1) * parallel * 0.015
    ) as GlobePoint
  })
}

export function globeCenter(nodes: readonly GeoMapNode[]): [number, number] {
  const points = nodes.flatMap((node) => {
    const location = globeLocation(node)
    return location ? [globePoint(...location)] : []
  })
  if (!points.length) return [105, 22]
  const mean = points.reduce(
    (sum, point) => sum.map((v, i) => v + point[i]) as GlobePoint,
    [0, 0, 0] as GlobePoint
  )
  if (Math.hypot(...mean) < 1e-8) {
    return globeLocation(nodes.find((node) => globeLocation(node))!)!
  }
  return [
    Math.atan2(mean[0], mean[2]) / radians,
    Math.atan2(mean[1], Math.hypot(mean[0], mean[2])) / radians,
  ]
}

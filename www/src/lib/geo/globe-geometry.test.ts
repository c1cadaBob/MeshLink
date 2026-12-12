import assert from "node:assert/strict"
import test from "node:test"
import { GeoLocation, GeoSource } from "../pb/common"
import type { GeoMapNode } from "./geo-layout"
import {
  globeArc,
  globeCenter,
  globeLocation,
  globePoint,
  globeAngularDistance,
  isLocalGlobeLink,
} from "./globe-geometry"

const node = (longitude: number, latitude = 0): GeoMapNode => ({
  id: "a",
  label: "a",
  status: "online",
  location: GeoLocation.create({
    source: GeoSource.GEOIP,
    longitude,
    latitude,
  }),
})

test("only validated geographic coordinates belong on the globe, including 0,0", () => {
  assert.deepEqual(globeLocation(node(0)), [0, 0])
  for (const [lon, lat] of [
    [Infinity, 0],
    [NaN, 0],
    [181, 0],
    [0, 91],
  ])
    assert.equal(globeLocation(node(lon, lat)), undefined)
  const lan = node(0)
  lan.location!.source = GeoSource.LAN
  assert.equal(globeLocation(lan), undefined)
  assert.equal(
    globeLocation({ id: "x", label: "x", status: "unknown" }),
    undefined
  )
})

test("spherical coordinates preserve cardinal directions and radius", () => {
  assert.deepEqual(globePoint(0, 0), [0, 0, 1])
  assert.ok(Math.abs(globePoint(90, 0)[0] - 1) < 1e-12)
  assert.ok(Math.abs(globePoint(0, 90)[1] - 1) < 1e-12)
  assert.ok(Math.abs(Math.hypot(...globePoint(-123, -45, 1.2)) - 1.2) < 1e-12)
})

test("connection arcs stay outside the globe with exact endpoints for short and antipodal links", () => {
  for (const end of [
    globePoint(0.000001, 0),
    globePoint(130, 40),
    globePoint(180, 0),
    globePoint(179.999999, 0),
  ]) {
    const start = globePoint(0, 0)
    const path = globeArc(start, end)
    assert.deepEqual(path[0], start)
    assert.deepEqual(path.at(-1), end)
    assert.ok(
      path.every(
        (point) =>
          point.every(Number.isFinite) && Math.hypot(...point) >= 1 - 1e-10
      )
    )
    assert.ok(Math.hypot(...path[48]) > 1)
  }
})

test("coincident GeoIP endpoints have no artificial geographic loop", () => {
  const start = globePoint(114.17, 22.3, 1.008)
  assert.deepEqual(globeArc(start, start), [])
  assert.equal(isLocalGlobeLink(start, start), true)
})

test("short arcs scale their height with distance and stay stable across the date line", () => {
  for (const [start, end] of [
    [globePoint(114.17, 22.3), globePoint(114.171, 22.3)],
    [globePoint(179.999, 22), globePoint(-179.999, 22)],
    [globePoint(0, 89.999), globePoint(180, 89.999)],
  ]) {
    const distance = globeAngularDistance(start, end)
    assert.ok(distance > 0 && distance < 0.005)
    assert.equal(isLocalGlobeLink(start, end), true)
    assert.ok(
      globeArc(start, end).every(
        (point) => Math.hypot(...point) < 1 + distance * 0.25
      )
    )
  }
  assert.equal(
    isLocalGlobeLink(globePoint(114.17, 22.3), globePoint(8.68, 50.1)),
    false
  )
})

test("global centering handles the date line and opposite nodes without NaNs", () => {
  const [lon] = globeCenter([node(179), node(-179)])
  assert.ok(Math.abs(Math.abs(lon) - 180) < 1e-10)
  assert.ok(globeCenter([node(0), node(180)]).every(Number.isFinite))
  assert.deepEqual(globeCenter([]), [105, 22])
})

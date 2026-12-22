import assert from "node:assert/strict"
import { test } from "node:test"
import { WireGuardConfig as Config, WireGuardLink as Link } from "./pb/types_wg"
import { GetNetworkTopologyResponse as Topology } from "./pb/api_wg"
import {
  connectionLatency,
  connectionPathState,
  connectionVisual,
  routeDirections,
  pairConnections,
} from "./wireguard-connections"
test("pairs keep saved identity and independent direction observations", () => {
  const members = [1, 2].map((id) =>
    Config.create({ id, agentId: "same", interfaceName: "wg0" })
  )
  const saved = [Link.create({ id: 12, fromWireguardId: 1, toWireguardId: 2 })]
  const planned = Topology.create({
    adjs: {
      1: {
        links: [
          Link.create({
            fromWireguardId: 1,
            toWireguardId: 2,
            inUse: true,
            routes: ["10.0.0.2/32"],
          }),
        ],
      },
    },
  })
  const candidates = Topology.create({
    adjs: {
      1: {
        links: [
          Link.create({
            fromWireguardId: 1,
            toWireguardId: 2,
            runtimeEndpoint: "a",
            reportedAtMs: 1000n,
            activeTransport: "udp",
          }),
        ],
      },
      2: {
        links: [
          Link.create({
            fromWireguardId: 2,
            toWireguardId: 1,
            runtimeEndpoint: "b",
            reportedAtMs: 1000n,
            activeTransport: "ws",
          }),
        ],
      },
    },
  })
  const [pair] = pairConnections(members, planned, candidates, saved, 2000)
  assert.equal(pair.source, "manual")
  assert.equal(pair.used, true)
  assert.equal(pair.directions[0].saved?.id, 12)
  assert.equal(pair.directions[0].observed?.runtimeEndpoint, "a")
  assert.equal(pair.directions[1].observed?.runtimeEndpoint, "b")
  assert.equal(pair.directions[1].saved, undefined)
  assert.deepEqual(pair.directions[0].planned?.routes, ["10.0.0.2/32"])
})
test("missing reverse observation is not copied and source is not inferred from adoption", () => {
  const [pair] = pairConnections(
    [1, 2].map((id) => Config.create({ id })),
    Topology.create(),
    Topology.create({
      adjs: {
        1: {
          links: [
            Link.create({ fromWireguardId: 1, toWireguardId: 2, inUse: true }),
          ],
        },
      },
    }),
    []
  )
  assert.equal(pair.source, "automatic")
  assert.equal(pair.used, false)
  assert.equal(pair.directions[1].candidate, undefined)
  assert.equal(pair.directions[1].observed, undefined)
})

test("unselected candidates and route defaults do not imply a working link", () => {
  const direction = { localId: 1, peerId: 2 }
  const candidate = Link.create({
    fromWireguardId: 1,
    toWireguardId: 2,
    latencyMs: 30,
    active: true,
  })
  assert.equal(connectionPathState(direction), "wg.unknown")
  assert.equal(
    connectionPathState({ ...direction, saved: candidate }),
    "wg.pathStates.configured"
  )
  assert.equal(
    connectionPathState({ ...direction, candidate }),
    "wg.pathStates.candidate"
  )
  assert.equal(
    connectionPathState({ ...direction, planned: candidate }),
    "wg.pathStates.candidate"
  )
  const planned = { ...candidate, inUse: true }
  assert.equal(
    connectionPathState({ ...direction, planned, candidate }),
    "wg.pathStates.planned"
  )
})

function samplePair(report: Partial<Link>, inUse = true) {
  const link = Link.create({
    fromWireguardId: 1,
    toWireguardId: 2,
    runtimeEndpoint: "[2001:db8::1]:51820",
    reportedAtMs: 200_000n,
    activeTransport: "udp",
    rateBps: 120,
    latencyMs: 30,
    recentHandshake: true,
    ...report,
  })
  return pairConnections(
    [1, 2].map((id) => Config.create({ id })),
    Topology.create({ adjs: { 1: { links: [{ ...link, inUse }] } } }),
    Topology.create({ adjs: { 1: { links: [link] } } }),
    [],
    200_000
  )[0]
}

test("stale, future, missing and legacy reports leave the plan unconfirmed", () => {
  for (const report of [
    { reportedAtMs: 79_999n },
    { reportedAtMs: 200_001n },
    { reportedAtMs: 0n },
    { runtimeEndpoint: undefined },
  ]) {
    const pair = samplePair(report)
    assert.equal(pair.directions[0].observed, undefined)
    assert.equal(
      connectionPathState(pair.directions[0]),
      "wg.pathStates.planned"
    )
    assert.deepEqual(connectionVisual(pair), {
      animated: false,
      latencyMs: undefined,
      unreachable: false,
    })
  }
})

test("a fresh handshake is distinct from adoption and sample traffic", () => {
  const active = samplePair({})
  assert.equal(
    connectionPathState(active.directions[0]),
    "wg.pathStates.handshake"
  )
  assert.equal(connectionPathState(active.directions[1]), "wg.unknown")
  assert.deepEqual(connectionVisual(active), {
    animated: true,
    latencyMs: 30,
    unreachable: false,
  })
  assert.equal(connectionVisual(samplePair({}, false)).animated, false)
  assert.equal(
    connectionVisual(samplePair({ recentHandshake: false })).animated,
    false
  )
  assert.equal(
    connectionVisual(samplePair({ activeTransport: "" })).animated,
    false
  )
  assert.equal(connectionVisual(samplePair({ rateBps: 0 })).animated, false)
})

test("unreachable sentinel on either end cancels movement even with another good report", () => {
  for (const latencyMs of [2147483647, 4294967295]) {
    const pair = samplePair({})
    const failure = Link.create({
      fromWireguardId: 2,
      toWireguardId: 1,
      latencyMs,
    })
    pair.directions[1].candidate = failure
    assert.equal(
      connectionPathState(pair.directions[1]),
      "wg.pathStates.unreachable"
    )
    assert.equal(connectionLatency(failure), "∞")
    assert.deepEqual(connectionVisual(pair), {
      animated: false,
      latencyMs: undefined,
      unreachable: true,
    })
  }
})

test("hop evidence follows the selected direction and never borrows reverse reports", () => {
  const pair = samplePair({})
  assert.equal(
    routeDirections([pair], [1, 2])[1]?.observed?.activeTransport,
    "udp"
  )
  assert.equal(routeDirections([pair], [2, 1])[1]?.observed, undefined)
  assert.deepEqual(routeDirections([pair], [1, 3]), [undefined, undefined])
})

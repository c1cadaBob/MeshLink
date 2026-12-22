import assert from "node:assert/strict"
import { test } from "node:test"
import { WGDeviceRuntimeInfo } from "./pb/types_wg"
import { checkDeviceProgress } from "./wireguard-check"

function sample(time: number, rx = 0n, tx = 0n, sec = 100n, nsec = 0n) {
  return WGDeviceRuntimeInfo.create({
    listenPort: 51820,
    extra: { observed_at_ms: String(time), access_point_uuid: "ap" },
    peers: [
      {
        publicKey: "device",
        rxBytes: 2n ** 54n + rx,
        txBytes: 2n ** 54n + tx,
        lastHandshakeTimeSec: sec,
        lastHandshakeTimeNsec: nsec,
      },
    ],
  })
}

test("history, keepalives and one-way traffic cannot confirm a new handshake with two-way traffic", () => {
  const start = sample(10)
  const status = (data: WGDeviceRuntimeInfo) =>
    checkDeviceProgress(data, "ap", start).status
  assert.equal(checkDeviceProgress(start, "ap").status, "wgCheck.ready")
  assert.equal(status(sample(11)), "wgCheck.idle")
  assert.equal(status(sample(11, 1n, 1n)), "wgCheck.active")
  assert.equal(status(sample(11, 1n, 0n, 101n)), "wgCheck.oneWay")
  assert.equal(status(sample(11, 0n, 1n, 101n)), "wgCheck.oneWay")
  assert.equal(status(sample(11, 0n, 0n, 101n)), "wgCheck.handshakeOnly")
  assert.deepEqual(
    checkDeviceProgress(sample(11, 1n, 3n, 100n, 1n), "ap", start),
    {
      status: "wgCheck.complete",
      fresh: true,
      rx: 1n,
      tx: 3n,
    }
  )
  assert.equal(
    checkDeviceProgress(sample(11, 1n, 1n, 0n), "ap", sample(10, 0n, 0n, 0n))
      .status,
    "wgCheck.noHandshake"
  )
})

test("reject stale reports, missing peers, changed paths, key rotation and counter resets", () => {
  const start = sample(1)
  const latest = sample(3, 10n, 11n, 101n)
  const check = (data: WGDeviceRuntimeInfo) =>
    checkDeviceProgress(data, "ap", start, latest).status
  assert.equal(check(sample(3, 12n, 12n, 102n)), "wgCheck.changed")
  assert.equal(check(sample(4, 9n, 12n, 102n)), "wgCheck.changed")
  assert.equal(check(sample(4, 12n, 12n, 100n)), "wgCheck.changed")
  const next = sample(4, 12n, 12n, 102n)
  assert.equal(check({ ...next, peers: [] }), "wgCheck.missing")
  assert.equal(check({ ...next, listenPort: 51821 }), "wgCheck.changed")
  assert.equal(
    checkDeviceProgress(next, "different", start).status,
    "wgCheck.changed"
  )
  next.peers[0].publicKey = "different"
  assert.equal(check(next), "wgCheck.changed")
})

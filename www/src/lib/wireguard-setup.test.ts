import assert from "node:assert/strict"
import test from "node:test"
import { AgentConnectionInfo } from "./pb/types_agent"
import { WireGuardConfig, WGDeviceRuntimeInfo, Endpoint } from "./pb/types_wg"
import {
  wireGuardAccessIssue,
  wireGuardUDPAddress,
  externalConfigIdentity,
} from "./wireguard-setup"

const access = WireGuardConfig.create({
  id: 1,
  uuid: "access",
  memberKind: "managed",
  advertisedEndpoints: [
    Endpoint.create({ type: "udp", host: "2001:db8::1", port: 51820 }),
  ],
})
const online = AgentConnectionInfo.create({ online: true })
const capable = WGDeviceRuntimeInfo.create({ relayCapable: true })
test("phone setup requires a UDP endpoint and confirmed online forwarding", () => {
  assert.equal(wireGuardUDPAddress(access), "udp://[2001:db8::1]:51820")
  assert.equal(
    wireGuardAccessIssue(undefined, online, capable),
    "wgSetup.chooseEntry"
  )
  assert.equal(
    wireGuardAccessIssue(
      {
        ...access,
        advertisedEndpoints: [
          Endpoint.create({ type: "ws", host: "example.test", port: 443 }),
        ],
      },
      online,
      capable
    ),
    "wgSetup.entryNeedsUDP"
  )
  assert.equal(
    wireGuardAccessIssue(
      access,
      AgentConnectionInfo.create({ online: false }),
      capable
    ),
    "wgSetup.entryOffline"
  )
  assert.equal(
    wireGuardAccessIssue(
      access,
      online,
      WGDeviceRuntimeInfo.create({ relayCapable: false })
    ),
    "wgSetup.entryNoRelay"
  )
  assert.equal(
    wireGuardAccessIssue(access, online, WGDeviceRuntimeInfo.create()),
    "wgSetup.entryRelayUnknown"
  )
  assert.equal(
    wireGuardAccessIssue(access, online, capable, true),
    "wgSetup.entryCheckFailed"
  )
  assert.equal(
    wireGuardAccessIssue(access, online, { ...capable, errno: 1 }),
    "wgSetup.entryFailed"
  )
  assert.equal(wireGuardAccessIssue(access, online, capable), undefined)
})
test("a configuration identity changes when exported credentials or access details change", () => {
  const original = WireGuardConfig.create({
    uuid: "phone",
    publicKey: "key",
    privateKey: "secret",
    localAddress: "10.1.0.2/32",
    accessPointUuid: "access",
    dnsServers: [],
  })
  const before = externalConfigIdentity(original)
  for (const patch of [
    { publicKey: "other" },
    { privateKey: "rotated" },
    { localAddress: "10.1.0.3/32" },
    { accessPointUuid: "new-access" },
    { dnsServers: ["10.1.0.1"] },
  ])
    assert.notEqual(externalConfigIdentity({ ...original, ...patch }), before)
  assert.equal(
    externalConfigIdentity({ ...original, displayName: "renamed" }),
    before
  )
})

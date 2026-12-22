import assert from "node:assert/strict"
import test from "node:test"
import { AgentConnectionInfo } from "./pb/types_agent"
import { WireGuardConfig, WGDeviceRuntimeInfo, Endpoint } from "./pb/types_wg"
import {
  wireGuardAccessIssue,
  wireGuardUDPAddress,
  wireGuardUDPPortForwardingMismatches,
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
test("saved public UDP endpoints explain the required NAT mapping when listener ports differ", () => {
  const saved = WireGuardConfig.create({
    ...access,
    listenPort: 51820,
    advertisedEndpoints: [
      Endpoint.create({ type: "udp", host: "public.example", port: 10022 }),
      Endpoint.create({ type: "ws", host: "public.example", port: 443 }),
    ],
  })
  assert.deepEqual(wireGuardUDPPortForwardingMismatches(saved), [
    { host: "public.example", publicPort: 10022, listenPort: 51820 },
  ])
  assert.deepEqual(
    wireGuardUDPPortForwardingMismatches({
      ...saved,
      advertisedEndpoints: [
        Endpoint.create({ type: "udp", host: "public.example", port: 51820 }),
      ],
    }),
    []
  )
  assert.deepEqual(
    wireGuardUDPPortForwardingMismatches({
      ...saved,
      advertisedEndpoints: [
        Endpoint.create({ type: "udp", host: "public.example", port: 10022 }),
        Endpoint.create({ type: "udp", host: "public.example", port: 10022 }),
      ],
    }),
    [{ host: "public.example", publicPort: 10022, listenPort: 51820 }]
  )
  assert.deepEqual(
    wireGuardUDPPortForwardingMismatches({
      ...saved,
      memberKind: "external",
    }),
    []
  )
  assert.deepEqual(
    wireGuardUDPPortForwardingMismatches({
      ...saved,
      listenPort: 0,
    }),
    []
  )
  assert.deepEqual(
    wireGuardUDPPortForwardingMismatches({
      ...saved,
      advertisedEndpoints: [
        Endpoint.create({ type: "ws", host: "public.example", port: 443 }),
      ],
    }),
    []
  )
})
test("a configuration identity changes when exported credentials or access details change", () => {
  const original = WireGuardConfig.create({
    uuid: "phone",
    publicKey: "key",
    panelManagedKey: true,
    localAddress: "10.1.0.2/32",
    accessPointUuid: "access",
    dnsServers: [],
  })
  const before = externalConfigIdentity(original)
  assert.equal(
    externalConfigIdentity({ ...original, privateKey: "ignored" }),
    before
  )
  for (const patch of [
    { publicKey: "other" },
    { panelManagedKey: false },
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

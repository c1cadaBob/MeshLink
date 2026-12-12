import assert from "node:assert/strict"
import test from "node:test"
import { WireGuardConfig } from "./pb/types_wg"
import { ApiError } from "./api/request"
import { readApiErrorDiagnostic } from "./api/diagnostic"
import {
  interfaceConfigurationConflicts,
  unusedInterfaceSettings,
  interfaceEndpointMismatch,
  wireGuardErrorAdvice,
} from "./wireguard-diagnostics"
const existing = WireGuardConfig.create({
  id: 1,
  uuid: "old",
  agentId: "a",
  memberKind: "managed",
  interfaceName: "wg0",
  listenPort: 51820,
  wsListenPort: 0,
})
const draft = WireGuardConfig.create({ ...existing, id: 0, uuid: "" })
test("node-wide conflicts include legacy WS fallback and name, but exclude self and other nodes", () => {
  const conflicts = interfaceConfigurationConflicts(draft, [
    existing,
    { ...existing, id: 2, uuid: "other", agentId: "b" },
  ])
  assert.deepEqual(
    conflicts.map((c) => c.field),
    ["listenPort", "wsListenPort", "interfaceName"]
  )
  assert.equal(conflicts[1].port, 51820)
  assert.equal(conflicts[0].resourceUuid, "old")
  assert.deepEqual(interfaceConfigurationConflicts(existing, [existing]), [])
  assert.deepEqual(
    interfaceConfigurationConflicts({ ...draft, memberKind: "external" }, [
      existing,
    ]),
    []
  )
  assert.deepEqual(
    interfaceConfigurationConflicts(
      {
        ...draft,
        listenPort: 51821,
        wsListenPort: 51822,
        interfaceName: "wg1",
      },
      [existing]
    ),
    []
  )
  assert.deepEqual(unusedInterfaceSettings(draft, [existing]), {
    port: 51821,
    interfaceName: "wg1",
  })
})
test("public endpoint mismatches distinguish UDP and WS listeners without rejecting explicit NAT mappings", () => {
  assert.deepEqual(
    interfaceEndpointMismatch(draft, "udp://example.test:10022"),
    { port: 10022, listener: 51820, protocol: "UDP" }
  )
  assert.equal(
    interfaceEndpointMismatch(draft, "udp://example.test:51820"),
    undefined
  )
  assert.deepEqual(
    interfaceEndpointMismatch(
      { ...draft, wsListenPort: 8443 },
      "wss://example.test:443/wg"
    ),
    { port: 443, listener: 8443, protocol: "TCP/WS" }
  )
  assert.equal(interfaceEndpointMismatch(draft, "not-an-endpoint"), undefined)
})
test("structured error parsing retains actionable fields and ignores malformed and unknown payloads", () => {
  const value = {
    reason: "wireguard_port_in_use",
    agentId: "a",
    conflicts: [
      {
        field: "listenPort",
        protocol: "UDP",
        port: 51820,
        resourceUuid: "old",
        interfaceName: "wg0",
      },
    ],
  }
  assert.deepEqual(readApiErrorDiagnostic(JSON.stringify(value)), value)
  for (const invalid of [
    "{",
    JSON.stringify({ ...value, reason: "unknown" }),
    JSON.stringify({ ...value, conflicts: [{ field: "privateKey" }] }),
    JSON.stringify({
      ...value,
      conflicts: [{ field: "listenPort", port: 70000 }],
    }),
  ])
    assert.equal(readApiErrorDiagnostic(invalid), undefined)
})
test("runtime advice identifies actual permission, sysctl, and process conflicts without claiming a configured owner", () => {
  assert.equal(
    wireGuardErrorAdvice(
      new Error("create TUN failed: operation not permitted")
    )?.title,
    "wgErrors.tunTitle"
  )
  assert.equal(
    wireGuardErrorAdvice(
      new Error("/proc/sys/net/ipv4/wg0/forwarding: read-only file system")
    )?.title,
    "wgErrors.sysctlTitle"
  )
  assert.equal(
    wireGuardErrorAdvice(new Error("listen udp: address already in use"))
      ?.title,
    "wgErrors.socketTitle"
  )
  assert.equal(
    wireGuardErrorAdvice(
      new ApiError("listen port is already used on this node", {
        kind: "business",
      })
    )?.title,
    "wgErrors.portConflict"
  )
  assert.equal(
    wireGuardErrorAdvice(new Error("unrelated network error")),
    undefined
  )
})

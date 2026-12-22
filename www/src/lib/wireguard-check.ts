import type { WGDeviceRuntimeInfo, WGPeerRuntimeInfo } from "./pb/types_wg"

function handshake(peer: WGPeerRuntimeInfo) {
  return peer.lastHandshakeTimeSec * 1_000_000_000n + peer.lastHandshakeTimeNsec
}

// 只比较同一轮、同一设备的实时样本。与上一帧比较可捕获仍高于初值的计数回退。
export function checkDeviceProgress(
  sample: WGDeviceRuntimeInfo,
  accessPointUuid: string,
  baseline?: WGDeviceRuntimeInfo,
  previous = baseline
) {
  const peer = sample.peers[0]
  const first = baseline?.peers[0]
  const last = previous?.peers[0]
  const observed = Number(sample.extra.observed_at_ms)
  if (
    !accessPointUuid ||
    sample.extra.access_point_uuid !== accessPointUuid ||
    !Number.isSafeInteger(observed) ||
    observed <= 0 ||
    (previous && observed <= Number(previous.extra.observed_at_ms))
  )
    return { status: "wgCheck.changed" } as const
  if (!peer) return { status: "wgCheck.missing" } as const
  if (!baseline) return { status: "wgCheck.ready" } as const
  if (
    !first ||
    !last ||
    !peer.publicKey ||
    first.publicKey !== peer.publicKey ||
    sample.listenPort !== baseline.listenPort ||
    sample.extra.udp_host !== baseline.extra.udp_host ||
    sample.extra.udp_port !== baseline.extra.udp_port ||
    peer.rxBytes < last.rxBytes ||
    peer.txBytes < last.txBytes ||
    handshake(peer) < handshake(last)
  )
    return { status: "wgCheck.changed" } as const

  const rx = peer.rxBytes - first.rxBytes
  const tx = peer.txBytes - first.txBytes
  const fresh = handshake(peer) > handshake(first)
  const status = !peer.lastHandshakeTimeSec
    ? "wgCheck.noHandshake"
    : rx && tx
      ? fresh
        ? "wgCheck.complete"
        : "wgCheck.active"
      : rx || tx
        ? "wgCheck.oneWay"
        : fresh
          ? "wgCheck.handshakeOnly"
          : "wgCheck.idle"
  return { status, rx, tx, fresh } as const
}

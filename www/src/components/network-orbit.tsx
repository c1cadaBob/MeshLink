import { useId } from "react"
import { landGrid, landMask } from "@/lib/geo/land-mask"
import { cn } from "@/lib/utils"

// 用项目已有的陆地数据生成装饰球面，不表达真实节点或连接状态。
const globePoints = (() => {
  const points: { x: number; y: number; land: boolean; opacity: number }[] = []
  for (let latitude = -66; latitude <= 78; latitude += 5) {
    for (let longitude = -180; longitude < 180; longitude += 5) {
      const phi = (latitude * Math.PI) / 180
      const theta = ((longitude - 100) * Math.PI) / 180
      const depth = Math.cos(phi) * Math.cos(theta)
      if (depth <= 0.04) continue
      const row = Math.floor((latitude + 90) / landGrid.step)
      const column = Math.floor((longitude + 180) / landGrid.step)
      const index = row * landGrid.columns + column
      const land = !!(landMask[index >> 3] & (1 << (index & 7)))
      points.push({
        x: 300 + 202 * Math.cos(phi) * Math.sin(theta),
        y: 278 - 202 * Math.sin(phi),
        land,
        opacity: land ? 0.3 + depth * 0.65 : 0.06 + depth * 0.09,
      })
    }
  }
  return points
})()

export function NetworkOrbit({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "")
  return (
    <svg
      viewBox="0 0 600 540"
      className={cn("network-orbit", className)}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={`${id}-halo`}>
          <stop offset="0" stopColor="#286cff" stopOpacity=".23" />
          <stop offset=".65" stopColor="#1455b8" stopOpacity=".1" />
          <stop offset="1" stopColor="#1455b8" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-sphere`} cx="38%" cy="28%" r="75%">
          <stop offset="0" stopColor="#173965" stopOpacity=".4" />
          <stop offset=".7" stopColor="#071a35" stopOpacity=".8" />
          <stop offset="1" stopColor="#030b19" />
        </radialGradient>
        <linearGradient id={`${id}-rim`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#99d6ff" stopOpacity=".85" />
          <stop offset=".45" stopColor="#5a91ff" stopOpacity=".28" />
          <stop offset="1" stopColor="#5a91ff" stopOpacity=".04" />
        </linearGradient>
      </defs>
      <circle cx="300" cy="278" r="272" fill={`url(#${id}-halo)`} />
      <g className="orbit-ring orbit-ring-back" fill="none" stroke="#6c9ef9">
        <ellipse
          cx="300"
          cy="278"
          rx="274"
          ry="98"
          strokeOpacity=".2"
          transform="rotate(-28 300 278)"
        />
        <ellipse
          cx="300"
          cy="278"
          rx="250"
          ry="118"
          strokeOpacity=".09"
          transform="rotate(30 300 278)"
        />
      </g>
      <circle
        cx="300"
        cy="278"
        r="202"
        fill={`url(#${id}-sphere)`}
        stroke={`url(#${id}-rim)`}
      />
      <g fill="#9ccaff">
        {globePoints.map((point, index) => (
          <circle
            key={index}
            cx={point.x}
            cy={point.y}
            r={point.land ? 1.55 : 0.8}
            opacity={point.opacity}
          />
        ))}
      </g>
      <g fill="none" stroke="#79b2ff" strokeWidth="1">
        <path d="M135 233 Q255 72 421 182" opacity=".5" />
        <path d="M191 384 Q310 139 461 294" opacity=".3" />
        <path d="M119 320 Q278 416 421 182" opacity=".2" />
      </g>
      <g className="orbit-beacons" fill="#c9e7ff">
        <circle cx="135" cy="233" r="3" />
        <circle cx="421" cy="182" r="3.5" />
        <circle cx="191" cy="384" r="2.5" />
        <circle cx="461" cy="294" r="2.5" />
        <circle cx="300" cy="114" r="1.5" />
      </g>
      <g fill="#7eafff" opacity=".45">
        <circle cx="94" cy="82" r="1" />
        <circle cx="473" cy="78" r="1.5" />
        <circle cx="538" cy="215" r="1" />
        <circle cx="61" cy="387" r="1" />
        <circle cx="425" cy="477" r="1" />
        <circle cx="157" cy="461" r="1.5" />
      </g>
    </svg>
  )
}

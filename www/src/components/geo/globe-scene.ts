import * as THREE from "three"
import {
  globeArc,
  globeCenter,
  globeLocation,
  globePoint,
  isLocalGlobeLink,
} from "@/lib/geo/globe-geometry"
import type { GeoMapEdge, GeoMapNode } from "@/lib/geo/geo-layout"
import {
  createGlobeSurface,
  createGlobeAtmosphere,
  createGlobeFrame,
} from "./globe-surface"
import { connectionLatencyTone } from "@/lib/wireguard-connections"

type Marker = { element: HTMLElement; node: GeoMapNode; point: THREE.Vector3 }
type Flight = {
  mesh: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>
  phase: number
}
type LocalLink = {
  edge: GeoMapEdge
  group: SVGGElement
  path: SVGPathElement
  trail?: SVGPathElement
  head?: SVGCircleElement
  start?: { x: number; y: number }
  control?: { x: number; y: number }
  end?: { x: number; y: number }
}
const svgNS = "http://www.w3.org/2000/svg"
export type GlobeEmphasis = {
  nodeId?: string
  edgeId?: string
  path?: readonly string[]
}

function disposeGroup(group: THREE.Object3D) {
  group.traverse((object) => {
    const mesh = object as THREE.Mesh
    mesh.geometry?.dispose()
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : []
    for (const material of materials) material.dispose()
  })
  group.clear()
}

export class GlobeScene {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(36, 1, 0.1, 30)
  private earth = new THREE.Group()
  private links = new THREE.Group()
  private sphere: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  private frameDecoration: THREE.Group
  private atmosphere: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>
  private grid: THREE.LineSegments<
    THREE.BufferGeometry,
    THREE.LineBasicMaterial
  >
  private texture: THREE.CanvasTexture
  private markers: Marker[] = []
  private flights: Flight[] = []
  private localLinks: LocalLink[] = []
  private localLayer: SVGSVGElement
  private nodes: readonly GeoMapNode[] = []
  private edges: readonly GeoMapEdge[] = []
  private emphasis: GlobeEmphasis = {}
  private longitude = 105
  private latitude = 22
  private distance = 3.75
  private zoomLevel = 1
  private frame = 0
  private lastTime = 0
  private visible = true
  private paused = false
  private reduced = window.matchMedia("(prefers-reduced-motion: reduce)")
  private rotate = false
  private disposed = false
  private resizeObserver: ResizeObserver
  private intersectionObserver: IntersectionObserver
  private themeObserver: MutationObserver
  private dark = document.documentElement.classList.contains("dark")
  private raycaster = new THREE.Raycaster()
  private edgeObjects: THREE.Object3D[] = []
  private pointers = new Map<number, { x: number; y: number }>()
  private canvasPointers = new Set<number>()
  private pinchDistance = 0
  private dragDistance = 0
  private width = 1
  private height = 1
  private onEdgeSelect?: (id: string | undefined) => void
  private onError: () => void
  private onZoomChange: (zoom: number) => void

  private host: HTMLElement

  constructor(
    host: HTMLElement,
    onError: () => void,
    onZoomChange: (zoom: number) => void = () => {}
  ) {
    this.host = host
    this.onError = onError
    this.onZoomChange = onZoomChange
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "low-power",
    })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
    this.renderer.setClearColor(0, 0)
    this.renderer.domElement.className = "geo-globe-canvas"
    this.renderer.domElement.setAttribute("aria-hidden", "true")
    host.prepend(this.renderer.domElement)
    this.localLayer = document.createElementNS(svgNS, "svg")
    this.localLayer.setAttribute("class", "geo-globe-local-links")
    this.renderer.domElement.after(this.localLayer)
    const surface = createGlobeSurface(this.dark)
    this.texture = surface.texture
    this.sphere = new THREE.Mesh(
      new THREE.SphereGeometry(1, 96, 64),
      surface.material
    )
    this.sphere.rotation.y = -Math.PI / 2
    this.earth.add(this.sphere)
    this.atmosphere = new THREE.Mesh(
      new THREE.SphereGeometry(1.065, 64, 48),
      createGlobeAtmosphere(this.dark)
    )
    this.frameDecoration = createGlobeFrame(this.dark)
    this.scene.add(this.frameDecoration)
    this.earth.add(this.atmosphere)
    const gridVertices: number[] = []
    function segment(a: THREE.Vector3, b: THREE.Vector3) {
      gridVertices.push(...a.toArray(), ...b.toArray())
    }
    for (let lat = -60; lat <= 60; lat += 15)
      for (let lon = -180; lon < 180; lon += 3)
        segment(
          new THREE.Vector3(...globePoint(lon, lat, 1.002)),
          new THREE.Vector3(...globePoint(lon + 3, lat, 1.002))
        )
    for (let lon = -180; lon < 180; lon += 30)
      for (let lat = -90; lat < 90; lat += 3)
        segment(
          new THREE.Vector3(...globePoint(lon, lat, 1.002)),
          new THREE.Vector3(...globePoint(lon, lat + 3, 1.002))
        )
    this.grid = new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.Float32BufferAttribute(gridVertices, 3)
      ),
      new THREE.LineBasicMaterial({
        color: this.dark ? "#87c6d9" : "#6892ad",
        transparent: true,
        opacity: this.dark ? 0.13 : 0.16,
        depthWrite: false,
      })
    )
    this.earth.add(this.grid, this.links)
    this.scene.add(this.earth)
    this.camera.position.z = this.distance
    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(host)
    this.intersectionObserver = new IntersectionObserver(
      ([entry]) => {
        this.visible = entry.isIntersecting
        this.invalidate()
      },
      { rootMargin: "80px" }
    )
    this.intersectionObserver.observe(host)
    this.themeObserver = new MutationObserver(() => this.updateTheme())
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    })
    this.reduced.addEventListener("change", this.invalidate)
    document.addEventListener("visibilitychange", this.invalidate)
    host.addEventListener("click", this.preventDraggedClick, true)
    host.addEventListener("pointerdown", this.pointerDown)
    host.addEventListener("pointermove", this.pointerMove)
    host.addEventListener("pointerup", this.pointerUp)
    host.addEventListener("pointercancel", this.pointerCancel)
    host.addEventListener("wheel", this.wheel, { passive: false })
    host.addEventListener("touchstart", this.touch, { passive: false })
    host.addEventListener("touchmove", this.touch, { passive: false })
    host.addEventListener("keydown", this.keyDown)
    host.addEventListener("mouseenter", this.pause)
    host.addEventListener("mouseleave", this.resume)
    host.addEventListener("focusin", this.pause)
    host.addEventListener("focusout", this.resume)
    this.renderer.domElement.addEventListener(
      "webglcontextlost",
      this.contextLost
    )
    this.resize()
  }

  setData(
    nodes: readonly GeoMapNode[],
    edges: readonly GeoMapEdge[],
    markers: Map<string, HTMLElement>,
    onEdgeSelect?: (id: string | undefined) => void
  ) {
    const first = !this.nodes.length
    const previousLocations = this.nodes
      .map((n) => `${n.id}:${globeLocation(n)}`)
      .join("|")
    this.nodes = nodes
    this.edges = edges
    this.onEdgeSelect = onEdgeSelect
    this.markers = nodes.flatMap((node) => {
      const location = globeLocation(node),
        element = markers.get(node.id)
      return location && element
        ? [
            {
              node,
              element,
              point: new THREE.Vector3(...globePoint(...location, 1.008)),
            },
          ]
        : []
    })
    if (
      first ||
      previousLocations !==
        nodes.map((n) => `${n.id}:${globeLocation(n)}`).join("|")
    )
      this.reset()
    this.buildLinks()
    this.invalidate()
  }

  setEmphasis(emphasis: GlobeEmphasis) {
    this.emphasis = emphasis
    this.buildLinks()
    this.invalidate()
  }
  setRotation(rotate: boolean) {
    this.rotate = rotate
    this.invalidate()
  }
  zoom(factor: number) {
    if (!Number.isFinite(factor) || factor <= 0) return
    this.zoomLevel = THREE.MathUtils.clamp(this.zoomLevel * factor, 0.55, 3)
    this.camera.zoom = this.zoomLevel
    this.camera.updateProjectionMatrix()
    this.onZoomChange(this.zoomLevel)
    this.invalidate()
  }
  reset(focus = false) {
    const [lon, lat] = globeCenter(this.nodes)
    this.longitude = lon
    this.latitude = THREE.MathUtils.clamp(lat, -65, 65)
    this.zoomLevel = focus ? 1.4 : 1
    this.camera.zoom = this.zoomLevel
    this.onZoomChange(this.zoomLevel)
    this.resize()
  }

  private buildLinks() {
    disposeGroup(this.links)
    this.flights = []
    this.localLinks = []
    this.localLayer.replaceChildren()
    this.edgeObjects = []
    const byId = new Map(this.markers.map((m) => [m.node.id, m]))
    const pairs = new Map<string, number>()
    const css = getComputedStyle(document.documentElement)
    const path = this.emphasis.path
    for (const edge of this.edges) {
      const a = byId.get(edge.source),
        b = byId.get(edge.target)
      if (!a || !b || a === b) continue
      const key = JSON.stringify([edge.source, edge.target].sort())
      const index = pairs.get(key) ?? 0
      pairs.set(key, index + 1)
      const selected =
        this.emphasis.edgeId === edge.id ||
        path?.some(
          (id, i) =>
            i > 0 &&
            ((id === edge.source && path[i - 1] === edge.target) ||
              (id === edge.target && path[i - 1] === edge.source))
        )
      const related =
        this.emphasis.nodeId &&
        [edge.source, edge.target].includes(this.emphasis.nodeId)
      const dimmed =
        (this.emphasis.edgeId || path || this.emphasis.nodeId) &&
        !selected &&
        !related
      const color = new THREE.Color(
        css
          .getPropertyValue(
            `--${edge.color ?? connectionLatencyTone(edge.latencyMs, edge.unreachable)}`
          )
          .trim()
      )
      const opacity = dimmed
        ? 0.14
        : selected || related
          ? 1
          : edge.candidate
            ? 0.35
            : 0.72
      const dashed = edge.candidate || (edge.dashed ?? edge.direct === false)
      if (isLocalGlobeLink(a.point.toArray(), b.point.toArray())) {
        const group = document.createElementNS(svgNS, "g")
        group.setAttribute("opacity", String(opacity))
        group.setAttribute("stroke", `#${color.getHexString()}`)
        group.setAttribute("fill", "none")
        group.dataset.edgeId = edge.id
        const path = document.createElementNS(svgNS, "path")
        path.setAttribute("stroke-width", selected || related ? "1.8" : "1.2")
        path.setAttribute("stroke-linecap", "round")
        if (dashed)
          path.setAttribute("stroke-dasharray", edge.candidate ? "2 4" : "4 3")
        group.append(path)
        if (this.onEdgeSelect) {
          const hit = document.createElementNS(svgNS, "path")
          hit.setAttribute("class", "geo-local-link-hit")
          hit.setAttribute("stroke", "transparent")
          hit.setAttribute("stroke-width", "12")
          hit.setAttribute("role", "button")
          hit.setAttribute("tabindex", "0")
          hit.setAttribute("aria-label", `${a.node.label} → ${b.node.label}`)
          hit.addEventListener("click", (event) => {
            event.stopPropagation()
            this.onEdgeSelect?.(edge.id)
          })
          hit.addEventListener("keydown", (event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault()
              this.onEdgeSelect?.(edge.id)
            }
          })
          group.append(hit)
        }
        const link: LocalLink = { edge, group, path }
        if (edge.animated && !edge.candidate && !edge.unreachable && !dimmed) {
          const trail = document.createElementNS(svgNS, "path")
          trail.setAttribute("stroke-width", "2.4")
          trail.setAttribute("stroke-linecap", "round")
          trail.setAttribute("pathLength", "100")
          trail.setAttribute("stroke-dasharray", "10 100")
          const head = document.createElementNS(svgNS, "circle")
          head.setAttribute("r", "2")
          head.setAttribute("fill", `#${color.getHexString()}`)
          head.setAttribute("stroke", "none")
          group.append(trail, head)
          link.trail = trail
          link.head = head
        }
        this.localLayer.append(group)
        this.localLinks.push(link)
        continue
      }
      const points = globeArc(a.point.toArray(), b.point.toArray(), index).map(
        (p) => new THREE.Vector3(...p)
      )
      if (points.length < 2) continue
      const material = dashed
        ? new THREE.LineDashedMaterial({
            color,
            transparent: true,
            opacity,
            dashSize: edge.candidate ? 0.015 : 0.035,
            gapSize: 0.018,
          })
        : new THREE.LineBasicMaterial({ color, transparent: true, opacity })
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(points),
        material
      )
      line.computeLineDistances()
      line.userData.edgeId = edge.id
      this.links.add(line)
      this.edgeObjects.push(line)
      if (!edge.candidate && !dimmed && (selected || related)) {
        const curve = new THREE.CatmullRomCurve3(points)
        this.links.add(
          new THREE.Mesh(
            new THREE.TubeGeometry(curve, 96, 0.004, 4, false),
            new THREE.MeshBasicMaterial({
              color,
              transparent: true,
              opacity: 0.13,
              depthWrite: false,
            })
          )
        )
      }
      if (edge.animated && !edge.candidate && !edge.unreachable && !dimmed) {
        const curve = new THREE.CatmullRomCurve3(points)
        const vertices = curve.getPoints(240)
        const geometry = new THREE.BufferGeometry().setFromPoints(vertices)
        geometry.setAttribute(
          "progress",
          new THREE.Float32BufferAttribute(
            vertices.map((_, i) => i / 240),
            1
          )
        )
        const material = new THREE.ShaderMaterial({
          uniforms: {
            head: { value: 0 },
            color: { value: color },
            pixelRatio: { value: this.renderer.getPixelRatio() },
          },
          vertexShader: `
            attribute float progress;
            uniform float head;
            uniform float pixelRatio;
            varying float opacity;
            void main() {
              float distance = head - progress;
              opacity = (1.0 - smoothstep(0.0, 0.12, distance)) * step(0.0, distance);
              gl_PointSize = (1.0 + 3.2 * opacity) * pixelRatio;
              gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
          `,
          fragmentShader: `
            uniform vec3 color;
            varying float opacity;
            void main() {
              float radius = length(gl_PointCoord - vec2(0.5));
              float disc = 1.0 - smoothstep(0.2, 0.5, radius);
              if (opacity < 0.01 || disc < 0.01) discard;
              gl_FragColor = vec4(mix(color, vec3(1.0), opacity * 0.25), opacity * disc);
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }
          `,
          transparent: true,
          depthWrite: false,
        })
        const mesh = new THREE.Points(geometry, material)
        this.links.add(mesh)
        this.flights.push({ mesh, phase: this.flights.length * 0.29 })
      }
    }
  }

  private updateTheme() {
    const dark = document.documentElement.classList.contains("dark")
    if (dark === this.dark) {
      this.buildLinks()
      this.invalidate()
      return
    }
    this.dark = dark
    this.texture.dispose()
    this.sphere.material.dispose()
    const surface = createGlobeSurface(dark)
    this.texture = surface.texture
    this.sphere.material = surface.material
    this.atmosphere.material.dispose()
    this.atmosphere.material = createGlobeAtmosphere(dark)
    disposeGroup(this.frameDecoration)
    this.scene.remove(this.frameDecoration)
    this.frameDecoration = createGlobeFrame(dark)
    this.scene.add(this.frameDecoration)
    this.grid.material.color.set(dark ? "#87c6d9" : "#6892ad")
    this.grid.material.opacity = dark ? 0.13 : 0.16
    this.buildLinks()
    this.invalidate()
  }

  private resize() {
    this.width = this.host.clientWidth
    this.height = this.host.clientHeight
    if (!this.width || !this.height) return
    this.camera.aspect = this.width / this.height
    this.camera.position.z =
      this.distance * Math.max(1, 0.86 / this.camera.aspect)
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(this.width, this.height, false)
    this.invalidate()
  }

  private projectMarkers() {
    const labels: { x: number; y: number }[] = []
    const positions: { x: number; y: number }[] = []
    const visible = new Map<string, { x: number; y: number }>()
    for (const { node, element, point } of [...this.markers].sort(
      (a, b) =>
        Number(b.node.kind === "master") - Number(a.node.kind === "master")
    )) {
      const world = point.clone().applyMatrix4(this.earth.matrixWorld)
      const facing = world.dot(this.camera.position.clone().sub(world)) > 0.015
      const projected = world.clone().project(this.camera)
      const x = ((projected.x + 1) * this.width) / 2
      const y = ((1 - projected.y) * this.height) / 2
      const onScreen =
        facing && x > 5 && x < this.width - 5 && y > 5 && y < this.height - 5
      element.hidden = !onScreen
      element.dataset.localConnected = "false"
      if (!onScreen) continue
      let dx = 0,
        dy = 0
      for (
        let i = 0;
        i < 24 &&
        positions.some((p) => Math.hypot(p.x - x - dx, p.y - y - dy) < 31);
        i++
      ) {
        const angle = i * 2.39996
        dx = Math.cos(angle) * (30 + 6 * Math.floor(i / 6))
        dy = Math.sin(angle) * (30 + 6 * Math.floor(i / 6))
      }
      positions.push({ x: x + dx, y: y + dy })
      visible.set(node.id, { x: x + dx, y: y + dy })
      element.style.transform = `translate(${x + dx}px,${y + dy}px)`
      element.style.setProperty("--leader-x", `${-dx}px`)
      element.style.setProperty("--leader-y", `${-dy}px`)
      element.style.setProperty("--leader-length", `${Math.hypot(dx, dy)}px`)
      element.style.setProperty("--leader-angle", `${Math.atan2(-dy, -dx)}rad`)
      element.dataset.displaced = String(Math.hypot(dx, dy) > 1)
      const label = element.querySelector<HTMLElement>(".geo-globe-label")
      if (label) {
        const emphasized =
          node.kind === "master" ||
          node.id === this.emphasis.nodeId ||
          this.emphasis.path?.includes(node.id)
        const show =
          emphasized ||
          !labels.some(
            (p) => Math.abs(p.x - x - dx) < 135 && Math.abs(p.y - y - dy) < 30
          )
        label.dataset.visible = String(show)
        label.dataset.side = x + dx > this.width - 150 ? "left" : "right"
        if (show) labels.push({ x: x + dx, y: y + dy })
      }
    }
    for (const link of this.localLinks) {
      const a = visible.get(link.edge.source),
        b = visible.get(link.edge.target)
      link.group.style.display = a && b ? "" : "none"
      if (!a || !b) {
        link.start = undefined
        continue
      }
      const dx = b.x - a.x,
        dy = b.y - a.y,
        distance = Math.hypot(dx, dy)
      if (distance < 22) {
        link.group.style.display = "none"
        link.start = undefined
        continue
      }
      const inset = 10
      const start = {
        x: a.x + (dx * inset) / distance,
        y: a.y + (dy * inset) / distance,
      }
      const end = {
        x: b.x - (dx * inset) / distance,
        y: b.y - (dy * inset) / distance,
      }
      const control = {
        x: (start.x + end.x) / 2 - (dy / distance) * 6,
        y: (start.y + end.y) / 2 + (dx / distance) * 6,
      }
      link.start = start
      link.control = control
      link.end = end
      this.markers
        .find((marker) => marker.node.id === link.edge.source)
        ?.element.setAttribute("data-local-connected", "true")
      this.markers
        .find((marker) => marker.node.id === link.edge.target)
        ?.element.setAttribute("data-local-connected", "true")
      const path = `M${start.x},${start.y} Q${control.x},${control.y} ${end.x},${end.y}`
      for (const element of link.group.querySelectorAll("path"))
        element.setAttribute("d", path)
    }
  }

  private invalidate = () => {
    if (this.disposed || this.frame) return
    this.frame = requestAnimationFrame(this.draw)
  }
  private draw = (time: number) => {
    this.frame = 0
    if (this.disposed || !this.visible || document.hidden) {
      this.lastTime = 0
      return
    }
    if (this.lastTime && time - this.lastTime < 32) {
      this.invalidate()
      return
    }
    const elapsed = this.lastTime
      ? Math.min(0.05, (time - this.lastTime) / 1000)
      : 0
    this.lastTime = time
    const animate = !this.reduced.matches
    if (this.rotate && animate && !this.paused && !this.pointers.size)
      this.longitude += elapsed * 3
    this.earth.rotation.set(
      (this.latitude * Math.PI) / 180,
      (-this.longitude * Math.PI) / 180,
      0,
      "XYZ"
    )
    this.earth.updateMatrixWorld(true)
    this.camera.updateMatrixWorld(true)
    for (const flight of this.flights) {
      flight.mesh.visible = animate
      flight.mesh.material.uniforms.head.value =
        (time / 3600 + flight.phase) % 1
    }
    this.projectMarkers()
    for (const link of this.localLinks) {
      if (!link.head || !link.trail) continue
      link.head.style.display = link.trail.style.display =
        animate && link.start ? "" : "none"
      if (!link.start || !link.control || !link.end) continue
      const progress = (time % 2400) / 2400
      const t = Math.min(1, progress / 0.8),
        u = 1 - t
      const opacity = progress > 0.8 ? 0 : Math.min(1, t * 8, (1 - t) * 8)
      link.head.setAttribute(
        "cx",
        String(
          u * u * link.start.x + 2 * u * t * link.control.x + t * t * link.end.x
        )
      )
      link.head.setAttribute(
        "cy",
        String(
          u * u * link.start.y + 2 * u * t * link.control.y + t * t * link.end.y
        )
      )
      link.head.setAttribute("opacity", String(opacity))
      link.trail.setAttribute("stroke-dashoffset", String(10 - t * 100))
      link.trail.setAttribute("opacity", String(opacity * 0.6))
    }
    this.renderer.render(this.scene, this.camera)
    if (
      animate &&
      ((this.rotate && !this.paused) ||
        this.flights.length ||
        this.localLinks.some((link) => link.head))
    )
      this.invalidate()
  }
  private pause = () => {
    this.paused = true
  }
  private resume = () => {
    this.paused = false
    this.invalidate()
  }
  private preventDraggedClick = (event: MouseEvent) => {
    if (this.dragDistance > 5) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  private pointerDown = (event: PointerEvent) => {
    if (!this.pointers.size) this.dragDistance = 0
    if (
      event.pointerType !== "touch" &&
      (event.target as HTMLElement).closest("button,a,[role=button]")
    )
      return
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (event.target === this.renderer.domElement)
      this.canvasPointers.add(event.pointerId)
    this.dragDistance = 0
    // A single touch stays with native page scrolling. Two touches rotate/pinch.
    if (event.pointerType !== "touch")
      this.host.setPointerCapture(event.pointerId)
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()]
      this.pinchDistance = Math.hypot(a.x - b.x, a.y - b.y)
    }
  }
  private pointerMove = (event: PointerEvent) => {
    const previous = this.pointers.get(event.pointerId)
    if (!previous) return
    const dx = event.clientX - previous.x,
      dy = event.clientY - previous.y
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (event.pointerType === "touch" && this.pointers.size < 2) return
    this.dragDistance += Math.hypot(dx, dy)
    this.longitude -= dx * 0.3
    this.latitude = THREE.MathUtils.clamp(this.latitude + dy * 0.3, -80, 80)
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()]
      const distance = Math.hypot(a.x - b.x, a.y - b.y)
      if (this.pinchDistance > 0) this.zoom(distance / this.pinchDistance)
      this.pinchDistance = distance
    }
    this.invalidate()
  }
  private pointerUp = (event: PointerEvent) => {
    if (!this.pointers.has(event.pointerId)) return
    this.pointers.delete(event.pointerId)
    const startedOnCanvas = this.canvasPointers.delete(event.pointerId)
    if (this.dragDistance < 5 && this.onEdgeSelect && startedOnCanvas) {
      const rect = this.host.getBoundingClientRect()
      this.raycaster.setFromCamera(
        new THREE.Vector2(
          (2 * (event.clientX - rect.left)) / this.width - 1,
          1 - (2 * (event.clientY - rect.top)) / this.height
        ),
        this.camera
      )
      this.raycaster.params.Line.threshold = 0.018
      const hit = this.raycaster.intersectObjects(this.edgeObjects)[0]
      const earthHit = this.raycaster.intersectObject(this.sphere)[0]
      this.onEdgeSelect(
        hit && (!earthHit || hit.distance < earthHit.distance)
          ? hit.object.userData.edgeId
          : undefined
      )
    }
    this.invalidate()
  }
  private pointerCancel = (event: PointerEvent) => {
    this.pointers.delete(event.pointerId)
    this.canvasPointers.delete(event.pointerId)
    this.pinchDistance = 0
  }
  private wheel = (event: WheelEvent) => {
    event.preventDefault()
    this.zoom(
      Math.exp(
        -event.deltaY *
          (event.deltaMode === 1
            ? 16
            : event.deltaMode === 2
              ? this.height
              : 1) *
          0.002
      )
    )
  }
  private touch = (event: TouchEvent) => {
    if (event.touches.length > 1) event.preventDefault()
  }
  private keyDown = (event: KeyboardEvent) => {
    if (event.target !== this.host) return
    if (
      ![
        "ArrowLeft",
        "ArrowRight",
        "ArrowUp",
        "ArrowDown",
        "+",
        "=",
        "-",
        "Home",
      ].includes(event.key)
    )
      return
    event.preventDefault()
    if (event.key === "ArrowLeft") this.longitude -= 12
    if (event.key === "ArrowRight") this.longitude += 12
    if (event.key === "ArrowUp") this.latitude = Math.min(80, this.latitude + 8)
    if (event.key === "ArrowDown")
      this.latitude = Math.max(-80, this.latitude - 8)
    if (["+", "="].includes(event.key)) this.zoom(1.15)
    if (event.key === "-") this.zoom(1 / 1.15)
    if (event.key === "Home") this.reset()
    this.invalidate()
  }
  private contextLost = (event: Event) => {
    event.preventDefault()
    this.onError()
  }

  dispose() {
    this.disposed = true
    cancelAnimationFrame(this.frame)
    this.resizeObserver.disconnect()
    this.intersectionObserver.disconnect()
    this.themeObserver.disconnect()
    this.reduced.removeEventListener("change", this.invalidate)
    document.removeEventListener("visibilitychange", this.invalidate)
    this.host.removeEventListener("click", this.preventDraggedClick, true)
    this.host.removeEventListener("pointerdown", this.pointerDown)
    this.host.removeEventListener("pointermove", this.pointerMove)
    this.host.removeEventListener("pointerup", this.pointerUp)
    this.host.removeEventListener("pointercancel", this.pointerCancel)
    this.host.removeEventListener("wheel", this.wheel)
    this.host.removeEventListener("touchstart", this.touch)
    this.host.removeEventListener("touchmove", this.touch)
    this.host.removeEventListener("keydown", this.keyDown)
    this.host.removeEventListener("mouseenter", this.pause)
    this.host.removeEventListener("mouseleave", this.resume)
    this.host.removeEventListener("focusin", this.pause)
    this.host.removeEventListener("focusout", this.resume)
    this.renderer.domElement.removeEventListener(
      "webglcontextlost",
      this.contextLost
    )
    this.texture.dispose()
    disposeGroup(this.scene)
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
    this.localLayer.remove()
  }
}

import * as THREE from "three"
import globeDetail from "@/lib/geo/globe-detail.json"

// Keep the same geographic source for the outline, texture and land grain.
// Alpha stores the land mask; the opaque surface shader supplies the ocean.
export function createGlobeSurface(dark: boolean) {
  const canvas = document.createElement("canvas")
  canvas.width = 4096
  canvas.height = 2048
  const ctx = canvas.getContext("2d")!
  ctx.scale(
    canvas.width / globeDetail.size.width,
    canvas.height / globeDetail.size.height
  )
  const land = new Path2D(globeDetail.land)
  const fill = ctx.createLinearGradient(0, 0, 0, globeDetail.size.height)
  fill.addColorStop(0, dark ? "#7eafc5" : "#6d9ebe")
  fill.addColorStop(0.45, dark ? "#5286a2" : "#77a5c6")
  fill.addColorStop(1, dark ? "#385d7d" : "#5a86a7")
  ctx.fillStyle = fill
  ctx.fill(land)
  ctx.save()
  ctx.clip(land)
  // Fine, quiet stippling follows the land instead of adding fictitious nodes.
  ctx.fillStyle = dark ? "#c6e8ef" : "#f3f9ff"
  ctx.globalAlpha = dark ? 0.19 : 0.22
  for (let y = 0; y < globeDetail.size.height; y += 2.5) {
    const offset = Math.round(y / 2.5) % 2 ? 1.25 : 0
    for (let x = offset; x < globeDetail.size.width; x += 2.5) {
      ctx.beginPath()
      ctx.arc(x, y, 0.28, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.restore()
  ctx.lineJoin = "round"
  ctx.lineWidth = 0.32
  ctx.strokeStyle = dark ? "#a8cfde" : "#4f7f9f"
  ctx.stroke(land)
  ctx.save()
  ctx.clip(land)
  ctx.lineWidth = 0.2
  ctx.globalAlpha = dark ? 0.44 : 0.4
  ctx.strokeStyle = dark ? "#a7c9d7" : "#507e9e"
  ctx.stroke(new Path2D(globeDetail.borders))
  ctx.restore()
  const texture = new THREE.CanvasTexture(canvas)
  // The shader performs its own lighting in linear color space.
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  const material = new THREE.ShaderMaterial({
    uniforms: {
      surfaceMap: { value: texture },
      oceanColor: { value: new THREE.Color(dark ? "#0b2947" : "#e1edf6") },
      rimColor: { value: new THREE.Color(dark ? "#74c7ed" : "#5794c9") },
      darkMode: { value: dark ? 1 : 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vUv = uv;
        vec4 positionInView = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-positionInView.xyz);
        gl_Position = projectionMatrix * positionInView;
      }
    `,
    fragmentShader: `
      uniform sampler2D surfaceMap;
      uniform vec3 oceanColor;
      uniform vec3 rimColor;
      uniform float darkMode;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 surface = texture2D(surfaceMap, vUv);
        vec3 normal = normalize(vNormal);
        vec3 view = normalize(vView);
        vec3 light = normalize(vec3(-0.65, 0.75, 1.0));
        float diffuse = max(dot(normal, light), 0.0);
        float facing = max(dot(normal, view), 0.0);
        float edge = pow(1.0 - facing, 3.8);
        float latitude = abs(vUv.y - 0.5) * 2.0;
        vec3 ocean = oceanColor * (0.88 + 0.22 * latitude);
        vec3 base = mix(ocean, surface.rgb, surface.a);
        float lightLevel = mix(0.58 + diffuse * 0.55, 0.28 + diffuse * 0.95, darkMode);
        vec3 color = base * lightLevel;
        vec3 halfLight = normalize(light + view);
        float reflection = pow(max(dot(normal, halfLight), 0.0), 56.0);
        color += (1.0 - surface.a) * reflection * mix(0.035, 0.045, darkMode) * vec3(0.6, 0.85, 1.0);
        color += rimColor * edge * mix(0.11, 0.34, darkMode) * (0.5 + diffuse * 0.5);
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  return { material, texture }
}

export function createGlobeAtmosphere(dark: boolean) {
  return new THREE.ShaderMaterial({
    uniforms: {
      glowColor: { value: new THREE.Color(dark ? "#59aedd" : "#7faed1") },
      strength: { value: dark ? 0.5 : 0.15 },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 positionInView = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-positionInView.xyz);
        gl_Position = projectionMatrix * positionInView;
      }
    `,
    fragmentShader: `
      uniform vec3 glowColor;
      uniform float strength;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec3 normal = normalize(vNormal);
        float facing = abs(dot(normal, normalize(vView)));
        // Both ends fade to zero so the atmosphere has no hard outer contour.
        float glow = smoothstep(0.0, 0.14, facing) * exp(-facing * 10.0);
        float light = 0.55 + 0.45 * max(dot(normal, normalize(vec3(-0.6, 0.7, 1.0))), 0.0);
        gl_FragColor = vec4(glowColor, glow * strength * light);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    side: THREE.BackSide,
    depthWrite: false,
  })
}

// These quiet rings are a geographic frame, independent of network edges.
export function createGlobeFrame(dark: boolean) {
  const frame = new THREE.Group()
  const vertices: number[] = []
  const circle = (
    radius: number,
    tilt: THREE.Euler,
    from: number,
    to: number
  ) => {
    let previous: THREE.Vector3 | undefined
    for (let i = 0; i <= 240; i++) {
      const angle = from + ((to - from) * i) / 240
      const point = new THREE.Vector3(
        radius * Math.cos(angle),
        0,
        radius * Math.sin(angle)
      ).applyEuler(tilt)
      if (previous) vertices.push(...previous.toArray(), ...point.toArray())
      previous = point
    }
  }
  circle(1.16, new THREE.Euler(0.38, 0.2, -0.28), 0, Math.PI * 2)
  circle(1.2, new THREE.Euler(0.46, 0.2, -0.28), Math.PI * 0.2, Math.PI * 1.36)
  const material = new THREE.LineBasicMaterial({
    color: dark ? "#739abc" : "#6b91b4",
    transparent: true,
    opacity: dark ? 0.23 : 0.24,
    depthWrite: false,
  })
  frame.add(
    new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.Float32BufferAttribute(vertices, 3)
      ),
      material
    )
  )
  const ticks: number[] = []
  const tilt = new THREE.Euler(0.38, 0.2, -0.28)
  for (let i = 0; i < 60; i++) {
    const angle = (i * Math.PI) / 30
    const inner = i % 5 === 0 ? 1.137 : 1.148
    for (const radius of [inner, 1.16])
      ticks.push(
        ...new THREE.Vector3(
          radius * Math.cos(angle),
          0,
          radius * Math.sin(angle)
        )
          .applyEuler(tilt)
          .toArray()
      )
  }
  frame.add(
    new THREE.LineSegments(
      new THREE.BufferGeometry().setAttribute(
        "position",
        new THREE.Float32BufferAttribute(ticks, 3)
      ),
      material.clone()
    )
  )
  return frame
}

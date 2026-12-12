import { readFileSync, writeFileSync } from "node:fs"
import { geoEquirectangular, geoPath } from "d3-geo"
import { feature, mesh } from "topojson-client"

const atlas = JSON.parse(
  readFileSync(
    new URL(import.meta.resolve("world-atlas/countries-50m.json")),
    "utf8"
  )
)
const size = { width: 1440, height: 720 }
const projection = geoEquirectangular()
  .scale(size.width / (2 * Math.PI))
  .translate([size.width / 2, size.height / 2])
  .precision(0.1)
const path = geoPath(projection).digits(2)
// Simplify in geographic degrees before projection, keeping small islands and lakes.
function simplify(points, tolerance = 0.04) {
  if (points.length <= 4) return points
  const keep = new Set([0, points.length - 1])
  const stack = [[0, points.length - 1]]
  while (stack.length) {
    const [start, end] = stack.pop()
    const a = points[start],
      b = points[end]
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      length = dx * dx + dy * dy
    let maximum = tolerance * tolerance,
      index = -1
    for (let i = start + 1; i < end; i++) {
      const point = points[i]
      const t = length
        ? Math.max(
            0,
            Math.min(
              1,
              ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length
            )
          )
        : 0
      const distance =
        (point[0] - a[0] - dx * t) ** 2 + (point[1] - a[1] - dy * t) ** 2
      if (distance > maximum) {
        maximum = distance
        index = i
      }
    }
    if (index >= 0) {
      keep.add(index)
      stack.push([start, index], [index, end])
    }
  }
  const result = [...keep].sort((a, b) => a - b).map((index) => points[index])
  return result.length >= 4 ? result : points
}
const land = feature(atlas, atlas.objects.land)
for (const f of land.features)
  f.geometry.coordinates = f.geometry.coordinates.map((polygon) =>
    polygon.map((ring) => simplify(ring))
  )
const borders = mesh(atlas, atlas.objects.countries, (a, b) => a !== b)
borders.coordinates = borders.coordinates.map((line) => simplify(line))
const data = {
  size,
  land: path(land),
  borders: path(borders),
}
writeFileSync(
  new URL("../src/lib/geo/globe-detail.json", import.meta.url),
  JSON.stringify(data) + "\n"
)
console.log(
  `Generated Natural Earth 1:50m globe detail: ${data.land.length} land and ${data.borders.length} border path characters`
)

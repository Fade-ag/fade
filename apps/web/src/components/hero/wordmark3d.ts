import * as THREE from "three";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import wordmark from "@/components/brand/wordmark.json";

const { x1, y1, x2, y2 } = wordmark.bounds;
const W = x2 - x1;
const CX = (x1 + x2) / 2;
const CY = (y1 + y2) / 2;

/** Wordmark height / width (the geometry is normalised to width 1). */
export const WORDMARK_RATIO = (y2 - y1) / W;

/**
 * Builds the chrome wordmark (extruded, bevelled, width 1, centred on the origin)
 * and a flat outline of it for the echo trail. Browser only (SVGLoader uses DOMParser).
 */
export function buildWordmark(divisions = 10) {
  const data = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${wordmark.d}"/></svg>`);
  // SVG is y-down in font units; flip to y-up and normalise to width 1.
  const map = (p: THREE.Vector2) => new THREE.Vector2((p.x - CX) / W, -(p.y - CY) / W);

  const shapes: THREE.Shape[] = [];
  const loops: THREE.Vector2[][] = [];
  for (const path of data.paths) {
    for (const source of path.toShapes()) {
      const outer = source.getPoints(divisions).map(map);
      const shape = new THREE.Shape(outer);
      loops.push(outer);
      for (const hole of source.holes) {
        const pts = hole.getPoints(divisions).map(map);
        shape.holes.push(new THREE.Path(pts));
        loops.push(pts);
      }
      shapes.push(shape);
    }
  }

  const depth = 0.052;
  const bevel = 0.0065;
  const extruded = new THREE.ExtrudeGeometry(shapes, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: 0.0042,
    bevelSegments: 5,
    curveSegments: 1,
  });
  extruded.translate(0, 0, -depth / 2);
  // Smooth the bevels and curves, keep letter corners crisp, keep the caps dead flat
  // so the chrome reflections don't warp across the faces.
  const mesh = toCreasedNormals(extruded, 0.62);
  const pos = mesh.getAttribute("position");
  const nor = mesh.getAttribute("normal");
  for (const g of mesh.groups) {
    if (g.materialIndex !== 0) continue;
    for (let i = g.start; i < g.start + g.count; i++) nor.setXYZ(i, 0, 0, pos.getZ(i) > 0 ? 1 : -1);
  }
  nor.needsUpdate = true;
  mesh.clearGroups();
  mesh.computeBoundingSphere();

  const seg: number[] = [];
  for (const loop of loops) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      if (a.equals(b)) continue;
      seg.push(a.x, a.y, 0, b.x, b.y, 0);
    }
  }
  const outline = new LineSegmentsGeometry();
  outline.setPositions(seg);

  return { mesh, outline };
}

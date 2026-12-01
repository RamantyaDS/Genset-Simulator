// Draw-call reduction without changing the look. Each clickable <Part> merges the static meshes it owns into one mesh
// per material, in its own frame, so the merged mesh slides with the part in the exploded views. It stops at nested
// parts (they bake themselves) and at groups marked `userData.noBake` (spinning or swinging pieces, and anything whose
// meshes are shown, hidden or scaled one by one). The originals stay in place, hidden, so clicks still find them.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Bakes run a few per frame, a frame after mounting, when drei helpers have their final geometry. */
const jobs = new Map<number, () => void>();
let nextJob = 1;
let pumping = false;
function pump() {
  const t0 = performance.now();
  for (const [id, run] of jobs) {
    jobs.delete(id);
    run();
    if (performance.now() - t0 > 6) break;
  }
  if (jobs.size) requestAnimationFrame(pump);
  else pumping = false;
}

const noRaycast = () => {};

/** Queue the bake of `root`'s own static meshes; returns the undo for unmounting. */
export function bakePart(root: THREE.Object3D) {
  const added: THREE.Mesh[] = [];
  const hidden: THREE.Mesh[] = [];
  const id = nextJob++;
  jobs.set(id, () => {
    root.updateWorldMatrix(true, true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const groups = new Map<THREE.Material, { geos: THREE.BufferGeometry[]; cast: boolean }>();
    const local = new THREE.Matrix4();
    const visit = (o: THREE.Object3D) => {
      if (o !== root && (o.userData.part || o.userData.noBake)) return;
      if (!o.visible) return;
      const m = o as THREE.Mesh;
      const text = (o as unknown as { isTroikaText?: boolean }).isTroikaText;
      if (m.isMesh && !text && !(o as THREE.InstancedMesh).isInstancedMesh && !Array.isArray(m.material) && m.geometry.attributes.position) {
        let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        g.clearGroups();
        local.multiplyMatrices(inv, m.matrixWorld);
        g.applyMatrix4(local);
        // a mirrored transform flips the winding: flip it back so faces stay outward
        if (local.determinant() < 0) {
          const p = g.attributes.position.array as Float32Array;
          const n = g.attributes.normal.array as Float32Array;
          const u = g.attributes.uv.array as Float32Array;
          for (let i = 0; i < p.length; i += 9) {
            for (const arr of [p, n]) for (let k = 0; k < 3; k++) [arr[i + 3 + k], arr[i + 6 + k]] = [arr[i + 6 + k], arr[i + 3 + k]];
            const j = (i / 9) * 6;
            for (let k = 0; k < 2; k++) [u[j + 2 + k], u[j + 4 + k]] = [u[j + 4 + k], u[j + 2 + k]];
          }
        }
        const e = groups.get(m.material) ?? { geos: [], cast: false };
        e.geos.push(g);
        e.cast ||= m.castShadow;
        groups.set(m.material, e);
        hidden.push(m);
      }
      for (const c of o.children) visit(c);
    };
    visit(root);
    for (const [mat, { geos, cast }] of groups) {
      const merged = mergeGeometries(geos);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = cast;
      mesh.receiveShadow = true;
      mesh.userData.baked = true;
      mesh.raycast = noRaycast; // the hidden originals answer clicks, with their exact shapes
      root.add(mesh);
      added.push(mesh);
    }
    for (const m of hidden) m.visible = false;
  });
  if (!pumping) {
    pumping = true;
    requestAnimationFrame(pump);
  }
  return () => {
    jobs.delete(id);
    for (const m of added) {
      root.remove(m);
      m.geometry.dispose();
    }
    for (const m of hidden) m.visible = true;
  };
}

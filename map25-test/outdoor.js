import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

// Photo/CAD placement studies, separate from walking routes and legacy 2.5D buildings.
export function createOutdoorLayer({ map, maplibregl, manifest, onStateChange }) {
  const assets = manifest.assets;
  const entries = new Map();
  const pending = new Set();
  const failed = new Set();
  const attempted = new Set();
  let active = true, requestedVisible = false, renderer, camera, loader;
  const basis = new THREE.Matrix4().set(1,0,0,0, 0,0,1,0, 0,1,0,0, 0,0,0,1);
  const origin = maplibregl.MercatorCoordinate.fromLngLat(manifest.origin, 0);
  const meter = origin.meterInMercatorCoordinateUnits();
  const matrix = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z)
    .scale(new THREE.Vector3(meter, meter, meter)).multiply(basis);
  const pointOf = a => {
    const lo = a.boundsENU[0], hi = a.boundsENU[1];
    return new maplibregl.MercatorCoordinate(origin.x + (lo[0]+hi[0])/2*meter,
      origin.y - (lo[1]+hi[1])/2*meter, 0).toLngLat();
  };
  const closeEnough = () => {
    const c = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter());
    return Math.hypot(c.x-origin.x,c.y-origin.y)/meter < 650;
  };
  const visible = () => requestedVisible && map.getPitch() > 5 && map.getZoom() >= 16.5 && closeEnough();
  const report = () => onStateChange?.({ loaded: entries.size, pending: pending.size,
    failed: failed.size, total: assets.length, visible: visible(),
    ids: [...entries.keys()], failedIds: [...failed] });
  function dispose(model) {
    const materials = new Set(), textures = new Set();
    model.traverse(o => {
      o.geometry?.dispose();
      for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) materials.add(m);
    });
    for (const m of materials) {
      for (const v of Object.values(m)) if (v?.isTexture) textures.add(v);
      m.dispose();
    }
    for (const t of textures) t.dispose();
  }
  function pump() {
    if (!active || !loader || !visible()) { report(); return; }
    const center = map.getCenter();
    const queue = assets.filter(a => !attempted.has(a.id)).sort((a,b) =>
      pointOf(a).distanceTo(center) - pointOf(b).distanceTo(center));
    while (pending.size < 2 && queue.length) {
      const cfg = queue.shift();
      attempted.add(cfg.id); pending.add(cfg.id); report();
      loader.load(cfg.url + '?v=' + manifest.version, gltf => {
        pending.delete(cfg.id);
        if (!active) { dispose(gltf.scene); return; }
        const scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight(0xfff8eb, 0x73856b, 2));
        const sun = new THREE.DirectionalLight(0xfff6e7, 2.1); sun.position.set(-30,60,40); scene.add(sun);
        // Preserve the original paint, roughness, embedded color and normal maps.
        scene.add(gltf.scene); entries.set(cfg.id, { scene, cfg });
        map.triggerRepaint(); report(); pump();
      }, undefined, error => {
        pending.delete(cfg.id); failed.add(cfg.id);
        console.warn('야외시설을 불러오지 못했습니다:', cfg.id, error);
        report(); pump();
      });
    }
  }
  function sync() { pump(); report(); map.triggerRepaint(); }
  return {
    layer: {
      id: 'outdoor-landmarks', type: 'custom', renderingMode: '3d',
      onAdd(m, gl) {
        renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
        renderer.autoClear = false; renderer.outputColorSpace = THREE.SRGBColorSpace;
        camera = new THREE.Camera(); loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
        map.on('moveend', sync); sync();
      },
      render(gl, args) {
        if (!renderer || !visible() || !entries.size) return;
        camera.projectionMatrix.fromArray(args?.defaultProjectionData?.mainMatrix || args).multiply(matrix);
        renderer.resetState();
        for (const { scene } of entries.values()) renderer.render(scene, camera);
        renderer.resetState();
      },
      onRemove() {
        active = false; map.off('moveend', sync);
        for (const { scene } of entries.values()) dispose(scene);
        entries.clear(); renderer?.dispose();
      }
    },
    setVisible(on) { requestedVisible = on; sync(); },
    retry() { for (const id of failed) attempted.delete(id); failed.clear(); sync(); },
    stats: () => ({ loaded: entries.size, failed: failed.size, pending: pending.size, total: assets.length })
  };
}

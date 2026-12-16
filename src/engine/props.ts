import * as THREE from 'three';
import type {
  ActorItem,
  AspectRatioPreset,
  LightItem,
  LightKind,
  LightTemp,
  PropItem,
  PropKind,
  SensorFormat,
} from '../types/scene';
import { ROOM_SPEC } from '../types/scene';
import { ASPECT_RATIOS, focalLengthToVerticalFovDeg } from './optics';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function setLayerRecursive(obj: THREE.Object3D, layer: number): void {
  obj.traverse((child) => {
    child.layers.set(layer);
  });
}

export function createClayMaterial(
  colorHex: number,
  roughness = 0.9,
  side: THREE.Side = THREE.FrontSide
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness,
    metalness: 0.0,
    side,
  });
}

export const CHARACTER_SWATCHES = [
  '#a86a52',
  '#5d7385',
  '#6f8266',
  '#9b7e54',
  '#7e6485',
  '#b56d7c',
  '#c29855',
  '#5a8b87',
] as const;

export const STUDIO_LIGHT_HEX = 0xfff0dc;

export const LIGHT_TEMP_HEX: Record<LightTemp, number> = {
  warm: STUDIO_LIGHT_HEX,
  neutral: STUDIO_LIGHT_HEX,
  cool: STUDIO_LIGHT_HEX,
};

export const LIGHT_KIND_LABELS: Record<LightKind, string> = {
  floor_lamp: 'Floor Lamp',
  key_light: 'Key Light',
  practical_bulb: 'Practical Bulb',
};

export interface RoomGroupBundle {
  group: THREE.Group;
  floor: THREE.Mesh;
  walls: {
    north: THREE.Mesh;
    south: THREE.Mesh;
    east: THREE.Mesh;
    west: THREE.Mesh;
  };
  ceiling: THREE.Mesh;
}

export function buildRoomGroup(): RoomGroupBundle {
  const { widthFt: w, depthFt: d, heightFt: h } = ROOM_SPEC;
  const thick = 0.4;
  const group = new THREE.Group();
  group.name = 'Room_Structure';

  const floorMat = createClayMaterial(0xc8c2b9, 0.94);
  const wallMat = createClayMaterial(0xdcd6ce, 0.92);
  const ceilMat = createClayMaterial(0xd4cec6, 0.95);

  const floor = new THREE.Mesh(new THREE.BoxGeometry(w, thick, d), floorMat);
  floor.name = 'Room_Floor';
  floor.position.set(0, -thick / 2, 0);
  floor.receiveShadow = true;
  floor.castShadow = false;
  group.add(floor);

  const makeWall = (
    name: string,
    sx: number,
    sy: number,
    sz: number,
    px: number,
    py: number,
    pz: number
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), wallMat.clone());
    mesh.name = name;
    mesh.position.set(px, py, pz);
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);
    return mesh;
  };

  const north = makeWall('Room_Wall_North', w + thick * 2, h, thick, 0, h / 2, -d / 2 - thick / 2);
  const south = makeWall('Room_Wall_South', w + thick * 2, h, thick, 0, h / 2, d / 2 + thick / 2);
  const west = makeWall('Room_Wall_West', thick, h, d, -w / 2 - thick / 2, h / 2, 0);
  const east = makeWall('Room_Wall_East', thick, h, d, w / 2 + thick / 2, h / 2, 0);

  const ceiling = new THREE.Mesh(new THREE.BoxGeometry(w + thick * 2, thick, d + thick * 2), ceilMat);
  ceiling.name = 'Room_Ceiling';
  ceiling.position.set(0, h + thick / 2, 0);
  ceiling.receiveShadow = false;
  ceiling.castShadow = false;
  group.add(ceiling);

  return {
    group,
    floor,
    walls: { north, south, east, west },
    ceiling,
  };
}

export function buildFloorGridGroup(): THREE.Group {
  const { widthFt: w, depthFt: d } = ROOM_SPEC;
  const halfW = w / 2;
  const halfD = d / 2;
  const group = new THREE.Group();
  group.name = 'Stage_Floor_Grid';

  const minorVerts: number[] = [];
  const majorVerts: number[] = [];
  const y = 0.02;

  for (let i = -halfW; i <= halfW; i += 1) {
    const target = i % 5 === 0 ? majorVerts : minorVerts;
    target.push(i, y, -halfD, i, y, halfD);
  }
  for (let j = -halfD; j <= halfD; j += 1) {
    const target = j % 5 === 0 ? majorVerts : minorVerts;
    target.push(-halfW, y, j, halfW, y, j);
  }

  const minorGeo = new THREE.BufferGeometry();
  minorGeo.setAttribute('position', new THREE.Float32BufferAttribute(minorVerts, 3));
  const minorLines = new THREE.LineSegments(
    minorGeo,
    new THREE.LineBasicMaterial({ color: 0x8a847a, transparent: true, opacity: 0.25 })
  );
  group.add(minorLines);

  const majorGeo = new THREE.BufferGeometry();
  majorGeo.setAttribute('position', new THREE.Float32BufferAttribute(majorVerts, 3));
  const majorLines = new THREE.LineSegments(
    majorGeo,
    new THREE.LineBasicMaterial({ color: 0x6f685e, transparent: true, opacity: 0.55 })
  );
  group.add(majorLines);

  setLayerRecursive(group, 1);
  return group;
}

/**
 * Ultra-minimal rigid clay figure (~5.8 ft standing / ~4.1 ft sitting) with clear nose/visor facing +Z.
 */
export function buildActorGroup(actor: ActorItem, index = 0): THREE.Group {
  const group = new THREE.Group();
  const safeLabel = actor.label.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || `Actor_${index + 1}`;
  group.name = safeLabel.startsWith('Actor_') ? safeLabel : `Actor_${safeLabel}`;
  group.userData = { entityKind: 'actor', entityId: actor.id };

  const swatchHex = actor.color || CHARACTER_SWATCHES[index % CHARACTER_SWATCHES.length];
  const accentColor = new THREE.Color(swatchHex);
  const tintedBodyColor = new THREE.Color(0xe5ddd1).lerp(accentColor, 0.22);

  const bodyMat = createClayMaterial(tintedBodyColor.getHex(), 0.88);
  const darkClayMat = createClayMaterial(0xcbc2b5, 0.9);
  const collarMat = createClayMaterial(accentColor.getHex(), 0.82);

  const addPart = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.x = rx;
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };

  // Base disk
  addPart(new THREE.CylinderGeometry(0.68, 0.72, 0.08, 20), darkClayMat, 0, 0.04, 0);

  if (actor.pose === 'standing') {
    // Legs
    addPart(new THREE.CylinderGeometry(0.14, 0.12, 2.55, 12), bodyMat, -0.22, 1.32, 0);
    addPart(new THREE.CylinderGeometry(0.14, 0.12, 2.55, 12), bodyMat, 0.22, 1.32, 0);
    // Pelvis / Hips
    addPart(new THREE.CylinderGeometry(0.42, 0.38, 0.45, 16), bodyMat, 0, 2.75, 0);
    // Torso
    addPart(new THREE.CylinderGeometry(0.5, 0.38, 1.75, 16), bodyMat, 0, 3.8, 0);
    // Subtle shoulder arms
    addPart(new THREE.CylinderGeometry(0.11, 0.09, 1.65, 10), bodyMat, -0.62, 3.7, 0);
    addPart(new THREE.CylinderGeometry(0.11, 0.09, 1.65, 10), bodyMat, 0.62, 3.7, 0);
    // Collar ring
    addPart(new THREE.CylinderGeometry(0.28, 0.34, 0.16, 16), collarMat, 0, 4.72, 0);
    // Head (~5.35ft eyeline, top ~5.8ft)
    addPart(new THREE.SphereGeometry(0.42, 18, 14), bodyMat, 0, 5.32, 0);
    // Clear facing nose / visor wedge (+Z)
    addPart(new THREE.ConeGeometry(0.14, 0.34, 8), collarMat, 0, 5.3, 0.46, Math.PI / 2);
  } else {
    // Sitting (~4.1 ft total, ~3.75 ft eyeline)
    // Lower legs (vertical, forward)
    addPart(new THREE.CylinderGeometry(0.13, 0.11, 1.55, 12), bodyMat, -0.22, 0.82, 0.62);
    addPart(new THREE.CylinderGeometry(0.13, 0.11, 1.55, 12), bodyMat, 0.22, 0.82, 0.62);
    // Thighs (horizontal)
    addPart(new THREE.CylinderGeometry(0.15, 0.14, 1.05, 12), bodyMat, -0.22, 1.56, 0.16, Math.PI / 2);
    addPart(new THREE.CylinderGeometry(0.15, 0.14, 1.05, 12), bodyMat, 0.22, 1.56, 0.16, Math.PI / 2);
    // Pelvis
    addPart(new THREE.CylinderGeometry(0.44, 0.4, 0.4, 16), bodyMat, 0, 1.65, -0.15);
    // Torso
    addPart(new THREE.CylinderGeometry(0.48, 0.38, 1.55, 16), bodyMat, 0, 2.55, -0.18);
    // Arms resting
    addPart(new THREE.CylinderGeometry(0.11, 0.09, 1.15, 10), bodyMat, -0.58, 2.45, -0.02, -0.35);
    addPart(new THREE.CylinderGeometry(0.11, 0.09, 1.15, 10), bodyMat, 0.58, 2.45, -0.02, -0.35);
    // Collar ring
    addPart(new THREE.CylinderGeometry(0.28, 0.34, 0.15, 16), collarMat, 0, 3.35, -0.18);
    // Head (~3.75ft eyeline)
    addPart(new THREE.SphereGeometry(0.41, 18, 14), bodyMat, 0, 3.82, -0.16);
    // Facing nose wedge (+Z)
    addPart(new THREE.ConeGeometry(0.14, 0.34, 8), collarMat, 0, 3.8, 0.3, Math.PI / 2);
  }

  group.position.set(actor.position.x, actor.position.y, actor.position.z);
  group.rotation.y = actor.rotationY;
  return group;
}

export const PROP_LABELS: Record<PropKind, string> = {
  table: 'Table',
  chair: 'Chair',
  sofa: 'Sofa',
  potted_plant: 'Potted Plant',
  floor_lamp: 'Floor Lamp',
  bookshelf: 'Bookshelf',
  wall_flat: 'Wall Flat',
  doorway_flat: 'Doorway Flat',
  crate: 'Apple Box',
  column: 'Column',
};

/**
 * Deterministic 0ms procedural clay prop builder (shared between live scene & .glb export).
 */
export function buildPropGroup(prop: PropItem): THREE.Group {
  const rng = mulberry32(prop.seed);
  const group = new THREE.Group();
  const safeName = prop.label.replace(/[^a-zA-Z0-9_]/g, '_');
  group.name = `Prop_${safeName}`;
  group.userData = { entityKind: 'prop', entityId: prop.id };

  const primaryMat = createClayMaterial(0xcfc7bc, 0.9);
  const accentMat = createClayMaterial(0xb8afa2, 0.92);
  const foliageMat = createClayMaterial(0x9da692, 0.88);
  const potMat = createClayMaterial(0xb99c8a, 0.9);

  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat = primaryMat
  ) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };

  const addCyl = (
    rt: number,
    rb: number,
    h: number,
    seg: number,
    x: number,
    y: number,
    z: number,
    mat = primaryMat
  ) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    return m;
  };

  switch (prop.kind) {
    case 'table': {
      const isRound = rng() > 0.55;
      const h = 2.4 + rng() * 0.45;
      if (isRound) {
        const r = 1.6 + rng() * 0.7;
        addCyl(r, r, 0.16, 20, 0, h, 0, primaryMat);
        addCyl(0.18, 0.28, h - 0.1, 14, 0, (h - 0.1) / 2, 0, accentMat);
        addCyl(r * 0.52, r * 0.58, 0.12, 16, 0, 0.06, 0, accentMat);
      } else {
        const tw = 3.2 + rng() * 2.0;
        const td = 2.0 + rng() * 1.1;
        addBox(tw, 0.18, td, 0, h, 0, primaryMat);
        const lx = tw / 2 - 0.25;
        const lz = td / 2 - 0.25;
        addBox(0.18, h, 0.18, -lx, h / 2, -lz, accentMat);
        addBox(0.18, h, 0.18, lx, h / 2, -lz, accentMat);
        addBox(0.18, h, 0.18, -lx, h / 2, lz, accentMat);
        addBox(0.18, h, 0.18, lx, h / 2, lz, accentMat);
      }
      break;
    }
    case 'chair': {
      const seatH = 1.45 + rng() * 0.18;
      const sw = 1.5 + rng() * 0.35;
      const sd = 1.5 + rng() * 0.3;
      const backH = 1.4 + rng() * 0.5;
      addBox(sw, 0.16, sd, 0, seatH, 0, primaryMat);
      addBox(sw, backH, 0.16, 0, seatH + backH / 2, -sd / 2 + 0.08, primaryMat);
      const lx = sw / 2 - 0.14;
      const lz = sd / 2 - 0.14;
      addBox(0.13, seatH, 0.13, -lx, seatH / 2, -lz, accentMat);
      addBox(0.13, seatH, 0.13, lx, seatH / 2, -lz, accentMat);
      addBox(0.13, seatH, 0.13, -lx, seatH / 2, lz, accentMat);
      addBox(0.13, seatH, 0.13, lx, seatH / 2, lz, accentMat);
      break;
    }
    case 'sofa': {
      const sw = 5.6 + rng() * 1.6;
      const sd = 2.6 + rng() * 0.4;
      addBox(sw, 1.2, sd, 0, 0.6, 0, accentMat);
      addBox(sw - 0.7, 0.45, sd - 0.4, 0, 1.4, 0.12, primaryMat);
      addBox(sw, 1.55, 0.55, 0, 1.9, -sd / 2 + 0.28, primaryMat);
      addBox(0.5, 1.1, sd, -sw / 2 + 0.25, 1.65, 0, primaryMat);
      addBox(0.5, 1.1, sd, sw / 2 - 0.25, 1.65, 0, primaryMat);
      break;
    }
    case 'potted_plant': {
      const potH = 1.0 + rng() * 0.65;
      const potTopR = 0.55 + rng() * 0.35;
      const potBotR = potTopR * (0.62 + rng() * 0.18);
      addCyl(potTopR, potBotR, potH, 14, 0, potH / 2, 0, potMat);
      addCyl(potTopR * 1.07, potTopR * 1.04, 0.12, 14, 0, potH - 0.04, 0, potMat);
      addCyl(potTopR * 0.9, potTopR * 0.9, 0.08, 12, 0, potH - 0.06, 0, accentMat);

      const stemCount = 5 + Math.floor(rng() * 5);
      for (let i = 0; i < stemCount; i++) {
        const angle = (i / stemCount) * Math.PI * 2 + rng() * 0.5;
        const tilt = 0.22 + rng() * 0.42;
        const stemLen = 1.1 + rng() * 1.5;
        const stem = new THREE.Mesh(
          new THREE.CylinderGeometry(0.035, 0.055, stemLen, 6),
          foliageMat
        );
        const midR = Math.sin(tilt) * (stemLen * 0.48);
        const midY = potH + Math.cos(tilt) * (stemLen * 0.48);
        stem.position.set(Math.cos(angle) * midR, midY, Math.sin(angle) * midR);
        stem.rotation.order = 'YXZ';
        stem.rotation.y = -angle;
        stem.rotation.z = -tilt;
        stem.castShadow = true;
        stem.receiveShadow = true;
        group.add(stem);

        // Low-poly leaf cluster at tip
        const tipR = Math.sin(tilt) * stemLen;
        const tipY = potH + Math.cos(tilt) * stemLen;
        const leaf = new THREE.Mesh(
          new THREE.IcosahedronGeometry(0.32 + rng() * 0.28, 0),
          foliageMat
        );
        leaf.scale.set(1.2, 0.55 + rng() * 0.4, 0.9 + rng() * 0.4);
        leaf.position.set(Math.cos(angle) * tipR, tipY, Math.sin(angle) * tipR);
        leaf.rotation.set(rng() * 1.2, angle, rng() * 1.2);
        leaf.castShadow = true;
        leaf.receiveShadow = true;
        group.add(leaf);
      }
      break;
    }
    case 'floor_lamp': {
      const h = 4.9 + rng() * 1.1;
      addCyl(0.62, 0.68, 0.14, 16, 0, 0.07, 0, accentMat);
      addCyl(0.06, 0.08, h - 0.8, 10, 0, (h - 0.8) / 2, 0, accentMat);
      addCyl(0.45, 0.85, 1.05, 16, 0, h - 0.35, 0, primaryMat);
      break;
    }
    case 'bookshelf': {
      const bw = 3.2 + rng() * 1.4;
      const bh = 6.2 + rng() * 1.4;
      const bd = 1.1;
      addBox(bw, bh, 0.12, 0, bh / 2, -bd / 2 + 0.06, accentMat);
      addBox(0.14, bh, bd, -bw / 2 + 0.07, bh / 2, 0, accentMat);
      addBox(0.14, bh, bd, bw / 2 - 0.07, bh / 2, 0, accentMat);
      const shelves = 4;
      for (let s = 0; s <= shelves; s++) {
        const sy = 0.2 + (s / shelves) * (bh - 0.35);
        addBox(bw - 0.14, 0.12, bd, 0, sy, 0, primaryMat);
        if (s < shelves) {
          const blockCount = 2 + Math.floor(rng() * 3);
          for (let b = 0; b < blockCount; b++) {
            const bookW = 0.35 + rng() * 0.65;
            const bookH = 0.65 + rng() * 0.45;
            const bx = -bw / 2 + 0.45 + (b / blockCount) * (bw - 0.9);
            addBox(bookW, bookH, bd * 0.65, bx, sy + 0.06 + bookH / 2, 0.05, accentMat);
          }
        }
      }
      break;
    }
    case 'wall_flat': {
      const fw = 7.0 + rng() * 3.0;
      const fh = 10.0;
      addBox(fw, fh, 0.35, 0, fh / 2, 0, primaryMat);
      // Studio rear brace
      const brace = addBox(0.22, 4.5, 0.22, 0, 2.0, -1.2, accentMat);
      brace.rotation.x = 0.52;
      break;
    }
    case 'doorway_flat': {
      const totalW = 10.0;
      const totalH = 10.0;
      const doorW = 3.2;
      const doorH = 7.0;
      const sideW = (totalW - doorW) / 2;
      addBox(sideW, totalH, 0.4, -(doorW / 2 + sideW / 2), totalH / 2, 0, primaryMat);
      addBox(sideW, totalH, 0.4, doorW / 2 + sideW / 2, totalH / 2, 0, primaryMat);
      addBox(doorW, totalH - doorH, 0.4, 0, doorH + (totalH - doorH) / 2, 0, primaryMat);
      // Trim header
      addBox(doorW + 0.4, 0.24, 0.52, 0, doorH + 0.12, 0, accentMat);
      break;
    }
    case 'crate': {
      const cw = 1.6 + rng() * 0.8;
      const ch = 1.2 + rng() * 0.8;
      const cd = 1.4 + rng() * 0.6;
      addBox(cw, ch, cd, 0, ch / 2, 0, primaryMat);
      addBox(cw + 0.06, 0.14, cd + 0.06, 0, ch - 0.07, 0, accentMat);
      addBox(cw + 0.06, 0.14, cd + 0.06, 0, 0.07, 0, accentMat);
      break;
    }
    case 'column': {
      const r = 0.65 + rng() * 0.35;
      const ch = 12.5;
      addBox(r * 2.4, 0.5, r * 2.4, 0, 0.25, 0, accentMat);
      addCyl(r, r * 1.06, ch - 1.0, 14, 0, ch / 2, 0, primaryMat);
      addBox(r * 2.4, 0.5, r * 2.4, 0, ch - 0.25, 0, accentMat);
      break;
    }
  }

  group.position.set(prop.position.x, prop.position.y, prop.position.z);
  group.rotation.y = prop.rotationY;
  group.scale.setScalar(prop.scale);
  return group;
}

/**
 * Builds the 3D fixture mesh for any LightItem:
 * - floor_lamp: Layer 0 physical practical lamp with glowing emissive shade (visible in both viewports & .glb)
 * - key_light: Layer 1 diorama-only C-stand + Fresnel spot head (off-camera studio light)
 * - practical_bulb: Layer 0 glowing matte-glass orb + Layer 1 floor drop-line
 */
export function buildLightFixtureGroup(light: LightItem, forExport = false): THREE.Group {
  const group = new THREE.Group();
  const safeName = light.label.trim().replace(/[^a-zA-Z0-9_-]+/g, '_') || light.kind;
  group.name = `Light_${safeName}`;
  group.userData = { entityKind: 'light', entityId: light.id };

  const tempHex = LIGHT_TEMP_HEX[light.temp];

  if (light.kind === 'floor_lamp') {
    const shadeY = Math.max(2.6, light.position.y);
    const poleH = Math.max(1.6, shadeY - 0.55);
    const standMat = createClayMaterial(0xa89f93, 0.88);
    const shadeMat = new THREE.MeshStandardMaterial({
      color: 0xf1e9dd,
      roughness: 0.85,
      metalness: 0,
      emissive: new THREE.Color(tempHex),
      emissiveIntensity: light.enabled ? Math.min(1.8, 0.35 + light.intensity * 0.48) : 0,
    });

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.68, 0.14, 16), standMat);
    base.position.y = 0.07;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, poleH, 10), standMat);
    pole.position.y = 0.14 + poleH / 2;
    pole.castShadow = true;
    pole.receiveShadow = true;
    group.add(pole);

    const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.88, 1.05, 16), shadeMat);
    shade.position.y = shadeY;
    shade.castShadow = false;
    shade.receiveShadow = false;
    group.add(shade);

    group.position.set(light.position.x, 0, light.position.z);
    return group;
  }

  if (light.kind === 'practical_bulb') {
    const bulbY = Math.max(0.35, light.position.y);
    const socketMat = createClayMaterial(0x4a4d54, 0.75);
    const orbMat = new THREE.MeshStandardMaterial({
      color: 0xf8f4ec,
      roughness: 0.4,
      metalness: 0,
      emissive: new THREE.Color(tempHex),
      emissiveIntensity: light.enabled ? Math.min(2.4, 0.55 + light.intensity * 0.65) : 0,
    });

    const socket = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.14, 12), socketMat);
    socket.position.y = bulbY - 0.24;
    group.add(socket);

    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), orbMat);
    orb.position.y = bulbY;
    group.add(orb);

    if (!forExport) {
      const dropGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, bulbY - 0.3, 0),
        new THREE.Vector3(0, 0.02, 0),
      ]);
      const drop = new THREE.Line(
        dropGeo,
        new THREE.LineBasicMaterial({ color: tempHex, transparent: true, opacity: 0.42 })
      );
      drop.raycast = () => {};
      drop.layers.set(1);
      group.add(drop);
    }

    group.position.set(light.position.x, 0, light.position.z);
    return group;
  }

  // key_light: Layer 1 diorama-only C-stand + compact Fresnel head
  const headY = Math.max(1.5, light.position.y);
  const standMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.7 });
  const lampMat = new THREE.MeshBasicMaterial({
    color: light.enabled ? tempHex : 0x4b4e54,
  });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.85, 0.12, 12), standMat);
  base.position.y = 0.06;
  group.add(base);

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, headY, 8), standMat);
  pole.name = 'KeyLight_Pole';
  pole.position.y = headY / 2;
  group.add(pole);

  const head = new THREE.Group();
  head.name = 'KeyLight_Head';
  head.position.y = headY;
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.62, 0.88), standMat);
  head.add(body);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.08, 12), lampMat);
  lens.rotation.x = Math.PI / 2;
  lens.position.z = 0.45;
  head.add(lens);
  group.add(head);

  group.position.set(light.position.x, 0, light.position.z);
  setLayerRecursive(group, 1);
  return group;
}

export interface CameraRigGizmoBundle {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  pickTarget: THREE.Group;
  frustumLines: THREE.LineSegments;
  focusPlane: THREE.Mesh;
  updateFrustum: (
    focalLengthMm: number,
    sensor: SensorFormat,
    aspectPreset: AspectRatioPreset,
    focusDistanceFt: number
  ) => void;
}

/**
 * Diorama-only (Layer 1) physical cinema camera rig + live 3D FOV frustum + focus-plane slice.
 */
export function buildCinemaCameraGizmoGroup(): CameraRigGizmoBundle {
  const group = new THREE.Group();
  group.name = 'CinemaCamera_Rig_Gizmo';

  const bodyGroup = new THREE.Group();
  const pickTarget = new THREE.Group();
  pickTarget.name = 'CinemaCamera_Body_PickTarget';
  pickTarget.userData = { entityKind: 'camera' };

  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.55, metalness: 0.2 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.45 });

  // Cinema body
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.65, 1.15), bodyMat);
  chassis.userData = { entityKind: 'camera' };
  pickTarget.add(chassis);

  // Top handle + tally bar
  const tally = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.1, 0.25), accentMat);
  tally.position.set(0, 0.42, -0.15);
  tally.userData = { entityKind: 'camera' };
  pickTarget.add(tally);

  // Matte box facing -Z (Three.js camera forward is -Z)
  const matteBox = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.58, 0.36), bodyMat);
  matteBox.position.set(0, 0, -0.78);
  matteBox.userData = { entityKind: 'camera' };
  pickTarget.add(matteBox);

  // Lens barrel
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.24, 0.38, 12), accentMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0, -0.58);
  barrel.userData = { entityKind: 'camera' };
  pickTarget.add(barrel);

  bodyGroup.add(pickTarget);
  group.add(bodyGroup);

  // Dynamic 3D FOV frustum wireframe (12 line segments = 24 vertices) — visual only, never blocks clicks
  const frustumGeo = new THREE.BufferGeometry();
  frustumGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
  const frustumLines = new THREE.LineSegments(
    frustumGeo,
    new THREE.LineBasicMaterial({ color: 0xf59e0b, transparent: true, opacity: 0.65 })
  );
  frustumLines.raycast = () => {};
  bodyGroup.add(frustumLines);

  // Translucent Focus-Plane slice — visual only, never blocks clicks on actors/props inside frustum
  const focusPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );
  focusPlane.raycast = () => {};
  bodyGroup.add(focusPlane);

  const updateFrustum = (
    focalLengthMm: number,
    sensor: SensorFormat,
    aspectPreset: AspectRatioPreset,
    focusDistanceFt: number
  ) => {
    const vFovRad = (focalLengthToVerticalFovDeg(focalLengthMm, sensor) * Math.PI) / 180;
    const aspect = ASPECT_RATIOS[aspectPreset];
    const nearD = 1.0;
    const farD = Math.min(26, Math.max(focusDistanceFt + 3, 12));
    const tanHalf = Math.tan(vFovRad / 2);

    const nh = nearD * tanHalf;
    const nw = nh * aspect;
    const fh = farD * tanHalf;
    const fw = fh * aspect;

    // 4 near corners, 4 far corners (camera looks down -Z)
    const nTL = [-nw, nh, -nearD];
    const nTR = [nw, nh, -nearD];
    const nBR = [nw, -nh, -nearD];
    const nBL = [-nw, -nh, -nearD];

    const fTL = [-fw, fh, -farD];
    const fTR = [fw, fh, -farD];
    const fBR = [fw, -fh, -farD];
    const fBL = [-fw, -fh, -farD];

    const segs = [
      // Near rect
      ...nTL, ...nTR, ...nTR, ...nBR, ...nBR, ...nBL, ...nBL, ...nTL,
      // Far rect
      ...fTL, ...fTR, ...fTR, ...fBR, ...fBR, ...fBL, ...fBL, ...fTL,
      // Rays
      ...nTL, ...fTL, ...nTR, ...fTR, ...nBR, ...fBR, ...nBL, ...fBL,
    ];
    const posAttr = frustumGeo.getAttribute('position') as THREE.BufferAttribute;
    posAttr.set(segs);
    posAttr.needsUpdate = true;

    const focD = Math.max(1.0, Math.min(35, focusDistanceFt));
    const focH = 2 * focD * tanHalf;
    const focW = focH * aspect;
    focusPlane.position.set(0, 0, -focD);
    focusPlane.scale.set(focW, focH, 1);
  };

  setLayerRecursive(group, 1);
  return { group, bodyGroup, pickTarget, frustumLines, focusPlane, updateFrustum };
}

import * as THREE from '/vendor/three/three.module.js';

// Gera pistas 3D em circuito fechado para os 8 temas, com geometria otimizada para PC antigo e celular fraco
export function buildTrack(scene, trackDef, enableParticles = true, qualityMode = 'medium') {
  const isVeryLow = qualityMode === 'very-low';
  scene.background = new THREE.Color(trackDef.skyColor);
  scene.fog = isVeryLow
    ? new THREE.Fog(trackDef.fogColor, 42, 175)
    : new THREE.Fog(trackDef.fogColor, 90, 420);

  // Luzes leves
  const ambient = new THREE.AmbientLight(0xffffff, trackDef.ambientIntensity);
  scene.add(ambient);

  const sun = new THREE.DirectionalLight(trackDef.sunColor, 0.95);
  sun.position.set(120, 200, 90);
  scene.add(sun);

  // Pontos de controle distintos por tema
  const controlPts = getControlPoints(trackDef.theme);
  const curve = new THREE.CatmullRomCurve3(controlPts, true, 'catmullrom', 0.5);

  const SEGMENTS = 220;
  const ROAD_HALF_WIDTH = 13.5;

  // Pré-calcula amostras da pista para física, IA e minimapa
  const samples = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const t = i / SEGMENTS;
    const pos = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, new THREE.Vector3(0, 1, 0)).normalize();
    samples.push({ t, pos, tangent, right });
  }

  // Chão base
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(2400, 2400),
    new THREE.MeshLambertMaterial({ color: trackDef.groundColor })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.15;
  scene.add(ground);

  // Mar na pista de Praia
  if (trackDef.theme === 'beach') {
    const ocean = new THREE.Mesh(
      new THREE.PlaneGeometry(2400, 1100),
      new THREE.MeshLambertMaterial({ color: '#0284c7' })
    );
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(0, -0.05, -620);
    scene.add(ocean);
  }

  // Malha única da pista (asfalto + zebras) para mínimo de draw calls
  const roadPositions = [];
  const roadIndices = [];
  const curbPositions = [];
  const curbColors = [];
  const curbIndices = [];

  const colorA = new THREE.Color(trackDef.curbColorA);
  const colorB = new THREE.Color(trackDef.curbColorB);

  for (let i = 0; i <= SEGMENTS; i++) {
    const s = samples[i % SEGMENTS];
    const leftEdge = s.pos.clone().addScaledVector(s.right, -ROAD_HALF_WIDTH);
    const rightEdge = s.pos.clone().addScaledVector(s.right, ROAD_HALF_WIDTH);
    roadPositions.push(leftEdge.x, 0.02, leftEdge.z, rightEdge.x, 0.02, rightEdge.z);

    // Zebras laterais
    const curbOutL = s.pos.clone().addScaledVector(s.right, -(ROAD_HALF_WIDTH + 1.4));
    const curbOutR = s.pos.clone().addScaledVector(s.right, ROAD_HALF_WIDTH + 1.4);
    curbPositions.push(
      curbOutL.x, 0.04, curbOutL.z,
      leftEdge.x, 0.04, leftEdge.z,
      rightEdge.x, 0.04, rightEdge.z,
      curbOutR.x, 0.04, curbOutR.z
    );
    const c = (Math.floor(i / 2) % 2 === 0) ? colorA : colorB;
    for (let k = 0; k < 4; k++) curbColors.push(c.r, c.g, c.b);

    if (i < SEGMENTS) {
      const rIdx = i * 2;
      roadIndices.push(rIdx, rIdx + 1, rIdx + 2, rIdx + 1, rIdx + 3, rIdx + 2);

      const cIdx = i * 4;
      curbIndices.push(
        cIdx, cIdx + 1, cIdx + 4, cIdx + 1, cIdx + 5, cIdx + 4,
        cIdx + 2, cIdx + 3, cIdx + 6, cIdx + 3, cIdx + 7, cIdx + 6
      );
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPositions, 3));
  roadGeo.setIndex(roadIndices);
  roadGeo.computeVertexNormals();
  scene.add(new THREE.Mesh(roadGeo, new THREE.MeshLambertMaterial({ color: trackDef.roadColor })));

  const curbGeo = new THREE.BufferGeometry();
  curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPositions, 3));
  curbGeo.setAttribute('color', new THREE.Float32BufferAttribute(curbColors, 3));
  curbGeo.setIndex(curbIndices);
  curbGeo.computeVertexNormals();
  scene.add(new THREE.Mesh(curbGeo, new THREE.MeshBasicMaterial({ vertexColors: true })));

  // Pórtico de Largada / Chegada
  const startS = samples[0];
  const gantry = new THREE.Group();
  gantry.position.copy(startS.pos);
  gantry.lookAt(startS.pos.clone().add(startS.tangent));

  const pillarMat = new THREE.MeshLambertMaterial({ color: '#1e293b' });
  const pL = new THREE.Mesh(new THREE.BoxGeometry(1.4, 9, 1.4), pillarMat);
  pL.position.set(-ROAD_HALF_WIDTH - 0.5, 4.5, 0);
  const pR = pL.clone();
  pR.position.x = ROAD_HALF_WIDTH + 0.5;
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 + 2.4, 2.2, 1.2),
    new THREE.MeshBasicMaterial({ color: '#00d2ff' })
  );
  banner.position.set(0, 8.2, 0);
  const finishLine = new THREE.Mesh(
    new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 2.2),
    new THREE.MeshBasicMaterial({ color: '#ffffff' })
  );
  finishLine.rotation.x = -Math.PI / 2;
  finishLine.position.y = 0.05;
  gantry.add(pL, pR, banner, finishLine);
  scene.add(gantry);

  // Cenário temático (prédios, árvores, pedras, postes)
  populateScenery(scene, samples, trackDef.theme, ROAD_HALF_WIDTH, enableParticles, qualityMode);

  return {
    curve,
    samples,
    roadHalfWidth: ROAD_HALF_WIDTH,
    totalSegments: SEGMENTS,
    getClosestSampleIndex(pos) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < samples.length; i++) {
        const dx = pos.x - samples[i].pos.x;
        const dz = pos.z - samples[i].pos.z;
        const d = dx * dx + dz * dz;
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return { index: bestIdx, distSq: bestDist };
    }
  };
}

function getControlPoints(theme) {
  switch (theme) {
    case 'mountain':
      return [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(140, 0, -40),
        new THREE.Vector3(240, 0, -160),
        new THREE.Vector3(120, 0, -250),
        new THREE.Vector3(190, 0, -370),
        new THREE.Vector3(20, 0, -430),
        new THREE.Vector3(-140, 0, -320),
        new THREE.Vector3(-90, 0, -170),
        new THREE.Vector3(-190, 0, -70)
      ];
    case 'desert':
      return [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(220, 0, 0),
        new THREE.Vector3(340, 0, -140),
        new THREE.Vector3(260, 0, -340),
        new THREE.Vector3(0, 0, -400),
        new THREE.Vector3(-240, 0, -310),
        new THREE.Vector3(-260, 0, -120)
      ];
    case 'circuit':
      return [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(210, 0, 0),
        new THREE.Vector3(300, 0, -90),
        new THREE.Vector3(230, 0, -240),
        new THREE.Vector3(80, 0, -210),
        new THREE.Vector3(-40, 0, -340),
        new THREE.Vector3(-230, 0, -280),
        new THREE.Vector3(-210, 0, -80)
      ];
    default:
      return [
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(180, 0, -20),
        new THREE.Vector3(270, 0, -140),
        new THREE.Vector3(190, 0, -300),
        new THREE.Vector3(10, 0, -350),
        new THREE.Vector3(-170, 0, -290),
        new THREE.Vector3(-220, 0, -140),
        new THREE.Vector3(-140, 0, -20)
      ];
  }
}

function populateScenery(scene, samples, theme, roadHalf, enableParticles, qualityMode = 'medium') {
  const isVeryLow = qualityMode === 'very-low';
  const step = isVeryLow ? 14 : (enableParticles ? 6 : 10);
  const isCity = theme === 'night' || theme === 'urban' || theme === 'rain';
  const isTree = theme === 'mountain' || theme === 'circuit' || theme === 'beach';

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const trunkGeo = new THREE.CylinderGeometry(0.45, 0.65, 5, 6);
  const crownGeo = new THREE.ConeGeometry(3.2, 7.5, 6);

  const cityMatA = new THREE.MeshLambertMaterial({ color: theme === 'night' ? '#1e293b' : '#475569' });
  const cityMatB = new THREE.MeshLambertMaterial({ color: theme === 'night' ? '#0f172a' : '#64748b' });
  const neonMat = new THREE.MeshBasicMaterial({ color: '#00d2ff' });
  const trunkMat = new THREE.MeshLambertMaterial({ color: '#78350f' });
  const leafMat = new THREE.MeshLambertMaterial({ color: theme === 'beach' ? '#16a34a' : '#14532d' });
  const rockMat = new THREE.MeshLambertMaterial({ color: theme === 'desert' ? '#9a3412' : '#57534e' });

  for (let i = 0; i < samples.length; i += step) {
    const s = samples[i];
    for (const side of [-1, 1]) {
      const dist = isVeryLow
        ? roadHalf + 9 + ((i * 7) % 6)
        : roadHalf + 10 + ((i * 17 + (side > 0 ? 7 : 3)) % 22);
      const px = s.pos.x + s.right.x * side * dist;
      const pz = s.pos.z + s.right.z * side * dist;

      if (isCity) {
        const h = isVeryLow ? (14 + ((i * 13) % 20)) : (16 + ((i * 13) % 44));
        const w = 10 + ((i * 7) % 10);
        const b = new THREE.Mesh(boxGeo, i % 2 === 0 ? cityMatA : cityMatB);
        b.scale.set(w, h, w);
        b.position.set(px, h * 0.5, pz);
        scene.add(b);

        if (!isVeryLow && theme === 'night' && i % (step * 2) === 0) {
          const strip = new THREE.Mesh(boxGeo, neonMat);
          strip.scale.set(w + 0.3, 0.7, w + 0.3);
          strip.position.set(px, h * 0.75, pz);
          scene.add(strip);
        }
      } else if (isTree) {
        const trunk = new THREE.Mesh(trunkGeo, trunkMat);
        trunk.position.set(px, 2.5, pz);
        const crown = new THREE.Mesh(crownGeo, leafMat);
        crown.position.set(px, 7.2, pz);
        scene.add(trunk, crown);
      } else {
        // Terra / Deserto: pedras & cânions
        const h = 4 + ((i * 11) % 12);
        const w = 5 + ((i * 5) % 9);
        const rock = new THREE.Mesh(boxGeo, rockMat);
        rock.scale.set(w, h, w);
        rock.position.set(px, h * 0.5 - 0.5, pz);
        rock.rotation.y = i * 0.5;
        scene.add(rock);
      }
    }
  }
}

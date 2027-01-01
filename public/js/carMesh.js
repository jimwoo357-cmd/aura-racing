import * as THREE from 'three';
import { hasCustomModel, getCachedCustomModelClone, modelHasNamedWheels } from './customVehicle.js';

// Construtor procedural de carros 3D low-poly ultra leve (sem shaders pesados)
// Quando há um modelo .glb personalizado salvo, substitui apenas o visual mantendo rodas/física originais.
export function createCarMesh(carDef, custom = {}, isPolice = false, forceProcedural = false) {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();
  bodyGroup.name = 'body_procedural';
  group.add(bodyGroup);

  const bodyColor = isPolice ? '#111827' : (custom.color || carDef?.defaultColor || '#e2e8f0');
  const accentColor = isPolice ? '#ffffff' : (carDef?.accentColor || '#1d4ed8');
  const wheelColor = custom.wheelColor || '#cbd5e1';
  const wheelStyle = custom.wheelStyle || '5-spoke';
  const style = isPolice ? 'sedan' : (carDef?.bodyStyle || 'coupe');
  const livery = isPolice ? 'police' : (carDef?.livery || 'clean');

  const bodyMat = new THREE.MeshLambertMaterial({ color: bodyColor });
  const accentMat = new THREE.MeshLambertMaterial({ color: accentColor });
  const glassMat = new THREE.MeshLambertMaterial({ color: '#0f172a' });
  const darkMat = new THREE.MeshLambertMaterial({ color: '#18181b' });

  // Chassi principal
  const length = style === 'hatch' ? 4.0 : style === 'muscle' ? 4.65 : 4.4;
  const width = style === 'super' ? 2.02 : 1.9;
  const height = style === 'super' ? 0.52 : 0.6;

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(width, height, length), bodyMat);
  chassis.name = 'chassis';
  chassis.position.y = 0.55;
  bodyGroup.add(chassis);

  // Cabine
  const cabLen = style === 'hatch' ? 2.3 : style === 'super' ? 1.85 : 2.05;
  const cabHeight = style === 'super' ? 0.42 : 0.48;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(width * 0.82, cabHeight, cabLen), glassMat);
  cabin.name = 'cabin';
  cabin.position.set(0, 0.55 + height * 0.5 + cabHeight * 0.45, style === 'super' ? -0.1 : -0.2);
  bodyGroup.add(cabin);

  // Teto pintado
  const roof = new THREE.Mesh(new THREE.BoxGeometry(width * 0.78, 0.08, cabLen * 0.72), bodyMat);
  roof.name = 'roof';
  roof.position.set(0, cabin.position.y + cabHeight * 0.5, cabin.position.z - 0.05);
  bodyGroup.add(roof);

  // Capô / detalhe frontal
  const hood = new THREE.Mesh(new THREE.BoxGeometry(width * 0.88, 0.08, length * 0.34), bodyMat);
  hood.name = 'hood';
  hood.position.set(0, 0.55 + height * 0.5, length * 0.28);
  bodyGroup.add(hood);

  // Liveries icônicas (BMW M3 GTR Most Wanted, faixas, polícia)
  if (livery === 'm3-gtr') {
    const stripeL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, length * 0.86), accentMat);
    stripeL.name = 'livery_stripe_l';
    stripeL.position.set(-width * 0.505, 0.56, 0);
    const stripeR = stripeL.clone();
    stripeR.name = 'livery_stripe_r';
    stripeR.position.x = width * 0.505;
    const hoodStripe = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.09, length * 0.36), accentMat);
    hoodStripe.name = 'livery_hood';
    hoodStripe.position.set(0, 0.55 + height * 0.51, length * 0.28);
    bodyGroup.add(stripeL, stripeR, hoodStripe);
  } else if (livery === 'racing-stripes' || livery === 'stripes') {
    const s1 = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, length * 0.96), accentMat);
    s1.name = 'livery_stripe_1';
    s1.position.set(-0.22, 0.55 + height * 0.51, 0);
    const s2 = s1.clone();
    s2.name = 'livery_stripe_2';
    s2.position.x = 0.22;
    bodyGroup.add(s1, s2);
  } else if (livery === 'police') {
    const doors = new THREE.Mesh(new THREE.BoxGeometry(width + 0.02, height * 0.9, length * 0.45), accentMat);
    doors.position.set(0, 0.55, -0.1);
    bodyGroup.add(doors);

    // Giroflex polícia
    const barRed = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.25), new THREE.MeshBasicMaterial({ color: '#ef4444' }));
    barRed.position.set(-0.28, roof.position.y + 0.12, roof.position.z);
    const barBlue = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.25), new THREE.MeshBasicMaterial({ color: '#3b82f6' }));
    barBlue.position.set(0.28, roof.position.y + 0.12, roof.position.z);
    bodyGroup.add(barRed, barBlue);
    group.userData.sirenRed = barRed;
    group.userData.sirenBlue = barBlue;
  }

  // Aerofólio traseiro (GT Wing)
  if (style !== 'hatch' && !isPolice) {
    const wingMat = darkMat;
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.14), wingMat);
    postL.name = 'wing_post_l';
    postL.position.set(-width * 0.34, 0.55 + height * 0.5 + 0.12, -length * 0.44);
    const postR = postL.clone();
    postR.name = 'wing_post_r';
    postR.position.x = width * 0.34;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(width * 0.96, 0.06, 0.32), wingMat);
    wing.name = 'wing_blade';
    wing.position.set(0, postL.position.y + 0.14, -length * 0.46);
    bodyGroup.add(postL, postR, wing);
  }

  // Faróis dianteiros e lanternas traseiras
  const headMat = new THREE.MeshBasicMaterial({ color: '#e0f2fe' });
  const tailMat = new THREE.MeshBasicMaterial({ color: '#ef4444' });
  const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.08), headMat);
  hl.name = 'headlight_l';
  hl.position.set(-width * 0.32, 0.58, length * 0.502);
  const hr = hl.clone();
  hr.name = 'headlight_r';
  hr.position.x = width * 0.32;
  const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.08), tailMat);
  tl.name = 'taillight_l';
  tl.position.set(-width * 0.3, 0.62, -length * 0.502);
  const tr = tl.clone();
  tr.name = 'taillight_r';
  tr.position.x = width * 0.3;
  bodyGroup.add(hl, hr, tl, tr);

  // Rodas (4 grupos rotativos originais — mantidos para animação e física)
  const wheels = [];
  const tireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 12);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.22, 0.22, 0.28, wheelStyle === 'mesh' ? 8 : 5);
  rimGeo.rotateZ(Math.PI / 2);
  const tireMat = new THREE.MeshLambertMaterial({ color: '#111111' });
  const rimMat = new THREE.MeshLambertMaterial({ color: wheelColor });

  const wheelDefs = [
    { name: 'wheel_fl', pos: [-width * 0.48, 0.36, length * 0.31] },
    { name: 'wheel_fr', pos: [width * 0.48, 0.36, length * 0.31] },
    { name: 'wheel_rl', pos: [-width * 0.48, 0.36, -length * 0.31] },
    { name: 'wheel_rr', pos: [width * 0.48, 0.36, -length * 0.31] }
  ];

  for (const wd of wheelDefs) {
    const wg = new THREE.Group();
    wg.name = wd.name;
    wg.position.set(wd.pos[0], wd.pos[1], wd.pos[2]);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.name = `${wd.name}_tire`;
    const rim = new THREE.Mesh(rimGeo, rimMat);
    rim.name = `${wd.name}_rim`;
    wg.add(tire, rim);
    group.add(wg);
    wheels.push(wg);
  }
  group.userData.wheels = wheels;

  // Neon embaixo do carro (se ativado)
  if (custom.neon && !isPolice) {
    const neonMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(width * 1.15, length * 0.95),
      new THREE.MeshBasicMaterial({ color: '#00d2ff', transparent: true, opacity: 0.45, side: THREE.DoubleSide })
    );
    neonMesh.name = 'underglow_neon';
    neonMesh.rotation.x = -Math.PI / 2;
    neonMesh.position.y = 0.04;
    bodyGroup.add(neonMesh);
  }

  // Substituição visual por modelo .glb personalizado salvo no IndexedDB
  if (!isPolice && !forceProcedural && carDef && hasCustomModel(carDef.id)) {
    const customVisual = getCachedCustomModelClone(carDef.id);
    if (customVisual) {
      customVisual.name = 'custom_glb_visual';
      bodyGroup.visible = false;
      if (modelHasNamedWheels(customVisual)) {
        for (const w of wheels) w.visible = false;
      }
      group.add(customVisual);
    }
  }

  return group;
}

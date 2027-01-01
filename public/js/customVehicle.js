import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const AURA_RACING_VERSION = '1.0';
export const MAX_GLB_BYTES = 15 * 1024 * 1024; // 15 MB

const DB_NAME = 'aura_racing_db';
const DB_VERSION = 1;
const STORE_NAME = 'custom_cars';

// Cache em memória dos modelos GLB já carregados do IndexedDB
const customModelCache = new Map();
const loader = new GLTFLoader();
const exporter = new GLTFExporter();

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'carId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erro ao abrir IndexedDB'));
  });
}

async function saveCustomGlb(carId, buffer) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({ carId, buffer, updatedAt: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Erro ao salvar no IndexedDB'));
  });
}

async function deleteCustomGlb(carId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(carId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Erro ao remover do IndexedDB'));
  });
}

async function getAllCustomGlbs() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error || new Error('Erro ao ler IndexedDB'));
  });
}

function parseGlbBuffer(arrayBuffer) {
  return new Promise((resolve, reject) => {
    loader.parse(
      arrayBuffer,
      '',
      (gltf) => resolve(gltf),
      (err) => reject(err || new Error('Falha ao interpretar GLB'))
    );
  });
}

export async function initCustomVehicles() {
  try {
    const records = await getAllCustomGlbs();
    for (const rec of records) {
      if (!rec || !rec.carId || !rec.buffer) continue;
      try {
        const gltf = await parseGlbBuffer(rec.buffer);
        customModelCache.set(rec.carId, gltf.scene);
      } catch (e) {
        console.warn(`Modelo salvo inválido para ${rec.carId}:`, e);
      }
    }
  } catch (e) {
    console.warn('IndexedDB indisponível:', e);
  }
}

export function hasCustomModel(carId) {
  return customModelCache.has(carId);
}

export function getCachedCustomModelClone(carId) {
  const cached = customModelCache.get(carId);
  return cached ? cached.clone(true) : null;
}

export function modelHasNamedWheels(root) {
  let found = false;
  root.traverse((obj) => {
    if (obj.name && /^(wheel|roda|pneu|tire|rim)/i.test(obj.name.trim())) {
      found = true;
    }
  });
  return found;
}

// Exporta o carro procedural atual como .glb com extras do Aura Racing
export function exportCarToGlb(carDef, carMesh) {
  return new Promise((resolve, reject) => {
    const exportScene = new THREE.Scene();
    exportScene.name = `Aura_${carDef.id}`;
    exportScene.userData = {
      auraRacingCarId: carDef.id,
      auraRacingVersion: AURA_RACING_VERSION
    };

    const clone = carMesh.clone(true);
    clone.name = carDef.id;
    clone.userData = {
      auraRacingCarId: carDef.id,
      auraRacingVersion: AURA_RACING_VERSION
    };
    exportScene.add(clone);

    exporter.parse(
      exportScene,
      (result) => {
        if (!(result instanceof ArrayBuffer)) {
          reject(new Error('Exportação não gerou binário GLB.'));
          return;
        }
        const blob = new Blob([result], { type: 'model/gltf-binary' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${carDef.id}-aura-custom.glb`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
        resolve();
      },
      (err) => reject(err || new Error('Erro ao exportar GLB')),
      { binary: true }
    );
  });
}

function hasGlbMagicBytes(buffer) {
  if (!buffer || buffer.byteLength < 12) return false;
  const bytes = new Uint8Array(buffer, 0, 4);
  // "glTF" em ASCII: 0x67 0x6C 0x74 0x66
  return bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x74 && bytes[3] === 0x66;
}

function extractAuraCarId(gltf) {
  const json = gltf.parser?.json || {};
  const candidates = [
    gltf.userData?.auraRacingCarId,
    gltf.scene?.userData?.auraRacingCarId,
    json.asset?.extras?.auraRacingCarId,
    json.extras?.auraRacingCarId,
    json.scenes?.[0]?.extras?.auraRacingCarId
  ];
  for (const c of candidates) {
    if (c) return String(c);
  }
  let found = null;
  gltf.scene?.traverse((obj) => {
    if (!found && obj.userData?.auraRacingCarId) {
      found = String(obj.userData.auraRacingCarId);
    }
  });
  return found;
}

export async function importCustomGlbFile(file, carDef, originalMesh, askConfirmFn) {
  if (!file) throw new Error('Nenhum arquivo selecionado.');

  const lowerName = (file.name || '').toLowerCase();
  if (!lowerName.endsWith('.glb')) {
    throw new Error('Formato inválido. Apenas arquivos .glb são aceitos.');
  }

  if (file.size > MAX_GLB_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`Arquivo muito grande (${mb} MB). O limite máximo é 15 MB.`);
  }

  const buffer = await file.arrayBuffer();

  if (!hasGlbMagicBytes(buffer)) {
    throw new Error('Arquivo inválido: assinatura "glTF" não encontrada no cabeçalho do .glb.');
  }

  let gltf;
  try {
    gltf = await parseGlbBuffer(buffer);
  } catch (err) {
    throw new Error(`Erro ao carregar o modelo 3D com GLTFLoader: ${err.message || err}`);
  }

  if (!gltf || !gltf.scene) {
    throw new Error('O arquivo .glb não contém uma cena 3D válida.');
  }

  // Valida extras auraRacingCarId
  const importedCarId = extractAuraCarId(gltf);
  if (importedCarId && importedCarId !== carDef.id) {
    throw new Error(
      `Este modelo pertence a outro carro ("${importedCarId}"), mas o carro selecionado é "${carDef.name}" (${carDef.id}).`
    );
  }
  if (!importedCarId) {
    const confirmed = await askConfirmFn(
      `O arquivo "${file.name}" não contém o identificador original (auraRacingCarId) — o editor externo pode ter removido os extras.\n\nDeseja aplicar este modelo em "${carDef.name}" mesmo assim?`
    );
    if (!confirmed) {
      return { cancelled: true };
    }
  }

  // Valida dimensões (50% a 200% do modelo original)
  const origBox = new THREE.Box3().setFromObject(originalMesh);
  const origSize = new THREE.Vector3();
  origBox.getSize(origSize);

  const impBox = new THREE.Box3().setFromObject(gltf.scene);
  const impSize = new THREE.Vector3();
  impBox.getSize(impSize);

  if (impSize.x <= 0.01 || impSize.y <= 0.01 || impSize.z <= 0.01) {
    throw new Error('O modelo importado está vazio ou tem dimensões nulas.');
  }

  const rx = impSize.x / Math.max(0.1, origSize.x);
  const ry = impSize.y / Math.max(0.1, origSize.y);
  const rz = impSize.z / Math.max(0.1, origSize.z);

  if (rx < 0.5 || rx > 2.0 || ry < 0.5 || ry > 2.0 || rz < 0.5 || rz > 2.0) {
    throw new Error(
      `Dimensões fora do permitido (50% a 200% do original).\n` +
      `Original: ${origSize.x.toFixed(2)}×${origSize.y.toFixed(2)}×${origSize.z.toFixed(2)}m | ` +
      `Importado: ${impSize.x.toFixed(2)}×${impSize.y.toFixed(2)}×${impSize.z.toFixed(2)}m.`
    );
  }

  // Salva no IndexedDB e atualiza cache
  await saveCustomGlb(carDef.id, buffer);
  customModelCache.set(carDef.id, gltf.scene);

  return {
    cancelled: false,
    hasNamedWheels: modelHasNamedWheels(gltf.scene)
  };
}

export async function restoreOriginalCarModel(carId) {
  customModelCache.delete(carId);
  await deleteCustomGlb(carId);
}

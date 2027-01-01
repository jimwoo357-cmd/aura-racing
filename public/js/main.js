import * as THREE from '/vendor/three/three.module.js';
import {
  CARS, TRACKS, PAINT_COLORS, WHEEL_STYLES, WHEEL_COLORS, STORY_CHAPTERS
} from './data.js';
import { createCarMesh } from './carMesh.js';
import { auraAudio } from './audio.js';
import { AuraRaceEngine } from './game.js';
import {
  initCustomVehicles,
  hasCustomModel,
  exportCarToGlb,
  importCustomGlbFile,
  restoreOriginalCarModel
} from './customVehicle.js';

function detectDefaultQualityMode() {
  const isSmallScreen =
    Math.min(window.screen?.width || 1920, window.screen?.height || 1080) <= 900 ||
    /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent || '');

  let weakGpu = false;
  try {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const rendererStr = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
      if (/mali-g52|mali-g51|mali-t|mali-4|adreno.*(3\d\d|4\d\d|5\d\d|610)|powervr|swiftshader|llvmpipe/i.test(rendererStr)) {
        weakGpu = true;
      }
    } else {
      weakGpu = true;
    }
  } catch (_) {}

  const lowMemOrCpu =
    (typeof navigator.deviceMemory === 'number' && navigator.deviceMemory <= 4) ||
    (typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 4);

  if ((isSmallScreen && (weakGpu || lowMemOrCpu)) || weakGpu) {
    return 'very-low';
  }
  return 'medium';
}

const savedSettingsRaw = localStorage.getItem('aura_settings');
const defaultSettings = {
  qualityMode: savedSettingsRaw ? 'medium' : detectDefaultQualityMode(),
  resolution: '480x270',
  particles: true,
  policeFree: true,
  laps: 3,
  volume: 65
};

// --- Estado Global Persistente ---
const state = {
  activeTab: 'inicio',
  selectedCarId: localStorage.getItem('aura_car') || 'bmw-m3-gtr',
  selectedTrackId: localStorage.getItem('aura_track') || 'night-city',
  favorites: JSON.parse(localStorage.getItem('aura_favs') || '["bmw-m3-gtr","nissan-skyline-r34"]'),
  tuning: JSON.parse(localStorage.getItem('aura_tuning') || '{}'),
  completedChapters: JSON.parse(localStorage.getItem('aura_story') || '[]'),
  settings: { ...defaultSettings, ...JSON.parse(savedSettingsRaw || '{}') }
};

function getCarCustom(carId) {
  const car = CARS.find(c => c.id === carId) || CARS[0];
  return state.tuning[carId] || {
    color: car.defaultColor,
    wheelStyle: '5-spoke',
    wheelColor: '#cbd5e1',
    neon: carId === 'bmw-m3-gtr',
    upgrades: { engine: 1, turbo: 1, nitro: 1, handling: 1 }
  };
}

function saveState() {
  localStorage.setItem('aura_car', state.selectedCarId);
  localStorage.setItem('aura_track', state.selectedTrackId);
  localStorage.setItem('aura_favs', JSON.stringify(state.favorites));
  localStorage.setItem('aura_tuning', JSON.stringify(state.tuning));
  localStorage.setItem('aura_story', JSON.stringify(state.completedChapters));
  localStorage.setItem('aura_settings', JSON.stringify(state.settings));
}

// --- 1. Splash Screen ---
const splashEl = document.getElementById('splash-screen');
const mainMenuEl = document.getElementById('main-menu');

function enterMenu() {
  if (!splashEl.classList.contains('hidden')) {
    auraAudio.playClick();
    splashEl.classList.add('hidden');
    mainMenuEl.classList.remove('hidden');
    initHeroPreview();
    renderCatalog();
  }
}

splashEl.addEventListener('click', enterMenu);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !splashEl.classList.contains('hidden')) enterMenu();
});

// --- 2. Preview 3D no Hero Banner ---
let heroRenderer, heroScene, heroCamera, heroCarGroup, heroRaf;

function initHeroPreview() {
  if (heroRenderer) return;
  const canvas = document.getElementById('hero-preview-canvas');
  heroRenderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'high-performance' });
  heroRenderer.setPixelRatio(state.settings.qualityMode === 'very-low' ? 0.75 : 1);
  heroScene = new THREE.Scene();
  heroCamera = new THREE.PerspectiveCamera(42, 16 / 9, 0.5, 50);
  heroCamera.position.set(4.5, 2.2, 5.2);
  heroCamera.lookAt(0, 0.6, 0);

  heroScene.add(new THREE.AmbientLight(0xffffff, 0.85));
  const dir = new THREE.DirectionalLight(0x7dd3fc, 1.1);
  dir.position.set(5, 8, 5);
  heroScene.add(dir);

  updateHero3DCar();

  const animateHero = () => {
    heroRaf = requestAnimationFrame(animateHero);
    if (mainMenuEl.classList.contains('hidden')) return;
    const w = canvas.clientWidth || 400;
    const h = canvas.clientHeight || 240;
    if (canvas.width !== w || canvas.height !== h) {
      heroRenderer.setSize(w, h, false);
      heroCamera.aspect = w / h;
      heroCamera.updateProjectionMatrix();
    }
    if (heroCarGroup) heroCarGroup.rotation.y += 0.008;
    heroRenderer.render(heroScene, heroCamera);
  };
  animateHero();
}

function updateHero3DCar() {
  if (!heroScene) return;
  if (heroCarGroup) heroScene.remove(heroCarGroup);
  const car = CARS.find(c => c.id === state.selectedCarId) || CARS[0];
  heroCarGroup = createCarMesh(car, getCarCustom(car.id), false);
  heroScene.add(heroCarGroup);
}

function updateHeroInfo(carOrTrack, isTrack = false) {
  const tagEl = document.getElementById('hero-tag');
  const titleEl = document.getElementById('hero-title');
  const descEl = document.getElementById('hero-desc');
  const statsEl = document.getElementById('hero-stats');

  if (isTrack) {
    tagEl.textContent = `PISTA • ${carOrTrack.badge}`;
    titleEl.textContent = carOrTrack.name;
    descEl.textContent = `${carOrTrack.subtitle} • Dificuldade: ${carOrTrack.difficulty}`;
    statsEl.classList.add('hidden');
  } else {
    const custom = getCarCustom(carOrTrack.id);
    const upg = custom.upgrades || { engine: 0, turbo: 0, nitro: 0, handling: 0 };
    const isCustomGlb = hasCustomModel(carOrTrack.id);
    tagEl.textContent = `${carOrTrack.category.toUpperCase()} • ${carOrTrack.brand.toUpperCase()}${isCustomGlb ? ' • 3D PERSONALIZADO' : ''}`;
    titleEl.textContent = carOrTrack.name;
    descEl.textContent = carOrTrack.desc;
    statsEl.classList.remove('hidden');
    document.getElementById('stat-speed').textContent = Math.min(100, carOrTrack.stats.speed + upg.engine * 2);
    document.getElementById('stat-accel').textContent = Math.min(100, carOrTrack.stats.accel + upg.turbo * 2);
    document.getElementById('stat-nitro').textContent = Math.min(100, carOrTrack.stats.nitro + upg.nitro * 2);
    document.getElementById('stat-hand').textContent = Math.min(100, carOrTrack.stats.handling + upg.handling * 2);
    updateHero3DCar();
  }

  const track = TRACKS.find(t => t.id === state.selectedTrackId) || TRACKS[0];
  document.getElementById('selected-track-chip').textContent = `Pista: ${track.name}`;
  document.getElementById('online-car-summary').textContent = `Carro atual: ${(CARS.find(c => c.id === state.selectedCarId) || CARS[0]).name}`;
  updateFavButton();
}

function updateFavButton() {
  const isFav = state.favorites.includes(state.selectedCarId);
  document.getElementById('btn-hero-fav').textContent = isFav ? '★ FAVORITO' : '⭐ FAVORITAR';
}

// --- 3. Navegação do Menu Inteligente ---
const catalogRowsEl = document.getElementById('catalog-rows');
const heroBannerEl = document.getElementById('hero-banner');
const searchWrapEl = document.getElementById('search-bar-wrap');
const storyPanelEl = document.getElementById('story-panel');
const onlinePanelEl = document.getElementById('online-panel');
const configPanelEl = document.getElementById('config-panel');

document.querySelectorAll('.nav-item').forEach(btn => {
  btn.addEventListener('click', () => {
    auraAudio.playClick();
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.activeTab = btn.dataset.tab;
    switchTab(state.activeTab);
  });
});

function switchTab(tab) {
  heroBannerEl.classList.add('hidden');
  searchWrapEl.classList.add('hidden');
  catalogRowsEl.classList.add('hidden');
  storyPanelEl.classList.add('hidden');
  onlinePanelEl.classList.add('hidden');
  configPanelEl.classList.add('hidden');

  if (tab === 'historia') {
    storyPanelEl.classList.remove('hidden');
    renderStory();
  } else if (tab === 'online') {
    onlinePanelEl.classList.remove('hidden');
    connectOnlineSocket();
  } else if (tab === 'config') {
    configPanelEl.classList.remove('hidden');
  } else {
    heroBannerEl.classList.remove('hidden');
    catalogRowsEl.classList.remove('hidden');
    if (tab === 'buscar') searchWrapEl.classList.remove('hidden');
    renderCatalog();
  }
}

document.getElementById('catalog-search-input').addEventListener('input', () => renderCatalog());

function renderCatalog() {
  const tab = state.activeTab;
  const query = (document.getElementById('catalog-search-input').value || '').trim().toLowerCase();
  const rows = [];

  if (tab === 'buscar' && query) {
    const matchedCars = CARS.filter(c => c.name.toLowerCase().includes(query) || c.brand.toLowerCase().includes(query));
    const matchedTracks = TRACKS.filter(t => t.name.toLowerCase().includes(query) || t.subtitle.toLowerCase().includes(query));
    if (matchedCars.length) rows.push({ title: 'Carros Encontrados', items: matchedCars, type: 'car' });
    if (matchedTracks.length) rows.push({ title: 'Pistas Encontradas', items: matchedTracks, type: 'track' });
  } else if (tab === 'carros') {
    const cats = ['Lendas', 'JDM & Tunados', 'Muscle & Americanos', 'Superesportivos'];
    for (const cat of cats) {
      rows.push({ title: cat, items: CARS.filter(c => c.category === cat), type: 'car' });
    }
  } else if (tab === 'pistas') {
    rows.push({ title: 'Todas as Pistas de AURA', items: TRACKS, type: 'track' });
  } else if (tab === 'favoritos') {
    const favCars = CARS.filter(c => state.favorites.includes(c.id));
    rows.push({ title: 'Seus Carros Favoritos', items: favCars, type: 'car' });
  } else {
    // Início: catálogo completo em fileiras horizontais + rolagem vertical
    rows.push({ title: 'Destaques & Lendas', items: CARS.filter(c => ['Lendas', 'Superesportivos'].includes(c.category)), type: 'car' });
    rows.push({ title: 'JDM & Tunados de Rua', items: CARS.filter(c => c.category === 'JDM & Tunados'), type: 'car' });
    rows.push({ title: 'Muscle & Americanos', items: CARS.filter(c => c.category === 'Muscle & Americanos'), type: 'car' });
    rows.push({ title: 'Pistas Disponíveis (Clique para Escolher)', items: TRACKS, type: 'track' });
  }

  catalogRowsEl.innerHTML = '';
  if (rows.length === 0) {
    catalogRowsEl.innerHTML = '<p style="color:#94a3b8">Nenhum item encontrado.</p>';
  }

  for (const row of rows) {
    const sec = document.createElement('div');
    sec.className = 'row-section';
    sec.innerHTML = `<div class="row-title"><span>${row.title}</span></div><div class="row-track"></div>`;
    const trackEl = sec.querySelector('.row-track');

    for (const item of row.items) {
      const card = document.createElement('div');
      const isSelected = row.type === 'car' ? item.id === state.selectedCarId : item.id === state.selectedTrackId;
      card.className = `catalog-card${isSelected ? ' selected' : ''}`;

      if (row.type === 'car') {
        const custom = getCarCustom(item.id);
        card.innerHTML = `
          <div class="card-hover-name">${item.name}</div>
          <div class="card-visual">
            <div class="card-car-silhouette" style="background:${custom.color}"></div>
          </div>
          <div class="card-badge">${item.brand.toUpperCase()}</div>
          <div class="card-title">${item.name}</div>
          <div class="card-sub">VEL ${item.stats.speed} • NITRO ${item.stats.nitro}</div>
        `;
        card.addEventListener('mouseenter', () => {
          updateHeroInfo(item, false);
          if (heroCarGroup) {
            heroScene.remove(heroCarGroup);
            heroCarGroup = createCarMesh(item, getCarCustom(item.id), false);
            heroScene.add(heroCarGroup);
          }
        });
        card.addEventListener('click', () => {
          auraAudio.playClick();
          state.selectedCarId = item.id;
          saveState();
          updateHeroInfo(item, false);
          renderCatalog();
        });
      } else {
        card.style.background = `linear-gradient(135deg, ${item.skyColor}, ${item.roadColor})`;
        card.innerHTML = `
          <div class="card-hover-name">${item.name}</div>
          <div class="card-badge">${item.badge}</div>
          <div class="card-title">${item.name}</div>
          <div class="card-sub">${item.difficulty}</div>
        `;
        card.addEventListener('mouseenter', () => updateHeroInfo(item, true));
        card.addEventListener('click', () => {
          auraAudio.playClick();
          state.selectedTrackId = item.id;
          saveState();
          updateHeroInfo(item, true);
          renderCatalog();
        });
      }
      trackEl.appendChild(card);
    }
    catalogRowsEl.appendChild(sec);
  }

  const currentCar = CARS.find(c => c.id === state.selectedCarId) || CARS[0];
  updateHeroInfo(currentCar, false);
}

// Botões do Hero
document.getElementById('btn-hero-fav').addEventListener('click', () => {
  auraAudio.playClick();
  const idx = state.favorites.indexOf(state.selectedCarId);
  if (idx >= 0) state.favorites.splice(idx, 1);
  else state.favorites.push(state.selectedCarId);
  saveState();
  updateFavButton();
});

// --- 4. Garagem / Tuning ---
const tuningModal = document.getElementById('tuning-modal');
document.getElementById('btn-hero-tune').addEventListener('click', openTuningModal);
document.getElementById('btn-close-tuning').addEventListener('click', () => {
  auraAudio.playClick();
  tuningModal.classList.add('hidden');
  renderCatalog();
});

function openTuningModal() {
  auraAudio.playClick();
  const car = CARS.find(c => c.id === state.selectedCarId) || CARS[0];
  const custom = getCarCustom(car.id);
  state.tuning[car.id] = custom;

  document.getElementById('tuning-car-name').textContent = `Tunar: ${car.name}`;

  const paintEl = document.getElementById('paint-swatches');
  paintEl.innerHTML = '';
  for (const p of PAINT_COLORS) {
    const sw = document.createElement('div');
    sw.className = `swatch${custom.color === p.hex ? ' active' : ''}`;
    sw.style.background = p.hex;
    sw.title = p.name;
    sw.onclick = () => {
      custom.color = p.hex;
      saveState();
      updateHero3DCar();
      openTuningModal();
    };
    paintEl.appendChild(sw);
  }

  const wsEl = document.getElementById('wheel-style-list');
  wsEl.innerHTML = '';
  for (const ws of WHEEL_STYLES) {
    const btn = document.createElement('button');
    btn.className = `chip-btn${custom.wheelStyle === ws.id ? ' active' : ''}`;
    btn.textContent = ws.name;
    btn.onclick = () => {
      custom.wheelStyle = ws.id;
      saveState();
      updateHero3DCar();
      openTuningModal();
    };
    wsEl.appendChild(btn);
  }

  const wcEl = document.getElementById('wheel-swatches');
  wcEl.innerHTML = '';
  for (const wc of WHEEL_COLORS) {
    const sw = document.createElement('div');
    sw.className = `swatch${custom.wheelColor === wc.hex ? ' active' : ''}`;
    sw.style.background = wc.hex;
    sw.title = wc.name;
    sw.onclick = () => {
      custom.wheelColor = wc.hex;
      saveState();
      updateHero3DCar();
      openTuningModal();
    };
    wcEl.appendChild(sw);
  }

  const bindUpg = (id, key, labelId) => {
    const el = document.getElementById(id);
    el.value = custom.upgrades[key];
    document.getElementById(labelId).textContent = `Nv ${el.value}`;
    el.oninput = () => {
      custom.upgrades[key] = Number(el.value);
      document.getElementById(labelId).textContent = `Nv ${el.value}`;
      saveState();
      updateHeroInfo(car, false);
    };
  };
  bindUpg('upg-engine', 'engine', 'upg-engine-val');
  bindUpg('upg-turbo', 'turbo', 'upg-turbo-val');
  bindUpg('upg-nitro', 'nitro', 'upg-nitro-val');
  bindUpg('upg-handling', 'handling', 'upg-hand-val');

  const neonEl = document.getElementById('upg-neon');
  neonEl.checked = Boolean(custom.neon);
  neonEl.onchange = () => {
    custom.neon = neonEl.checked;
    saveState();
    updateHero3DCar();
  };

  refreshGlbTuningUI(car.id);
  tuningModal.classList.remove('hidden');
}

function setGlbStatus(text, type = 'info') {
  const el = document.getElementById('glb-status-msg');
  if (!text) {
    el.classList.add('hidden');
    el.textContent = '';
    el.className = 'status-msg hidden';
    return;
  }
  el.textContent = text;
  el.className = `status-msg${type === 'error' ? ' error' : type === 'success' ? ' success' : ''}`;
}

function refreshGlbTuningUI(carId) {
  const isCustom = hasCustomModel(carId);
  document.getElementById('glb-active-badge').classList.toggle('hidden', !isCustom);
  document.getElementById('btn-restore-glb').disabled = !isCustom;
  setGlbStatus('');
}

document.getElementById('btn-export-glb').addEventListener('click', async () => {
  auraAudio.playClick();
  const car = CARS.find(c => c.id === state.selectedCarId) || CARS[0];
  try {
    setGlbStatus('Gerando arquivo .glb...', 'info');
    const originalMesh = createCarMesh(car, getCarCustom(car.id), false, true);
    await exportCarToGlb(car, originalMesh);
    setGlbStatus(`Modelo "${car.id}-aura-custom.glb" baixado com sucesso!`, 'success');
  } catch (err) {
    setGlbStatus(`Erro ao exportar: ${err.message || err}`, 'error');
  }
});

const importGlbInput = document.getElementById('input-import-glb');
document.getElementById('btn-import-glb').addEventListener('click', () => {
  auraAudio.playClick();
  importGlbInput.value = '';
  importGlbInput.click();
});

importGlbInput.addEventListener('change', async () => {
  const file = importGlbInput.files?.[0];
  if (!file) return;
  const car = CARS.find(c => c.id === state.selectedCarId) || CARS[0];
  try {
    setGlbStatus('Validando e carregando modelo .glb...', 'info');
    const originalMesh = createCarMesh(car, getCarCustom(car.id), false, true);
    const result = await importCustomGlbFile(
      file,
      car,
      originalMesh,
      (msg) => Promise.resolve(window.confirm(msg))
    );
    if (result.cancelled) {
      setGlbStatus('Importação cancelada pelo jogador.', 'info');
      return;
    }
    refreshGlbTuningUI(car.id);
    updateHeroInfo(car, false);
    renderCatalog();
    const wheelsNote = result.hasNamedWheels
      ? 'Rodas personalizadas detectadas.'
      : 'Rodas originais do jogo mantidas.';
    setGlbStatus(`Modelo aplicado e salvo no navegador! ${wheelsNote}`, 'success');
  } catch (err) {
    setGlbStatus(err.message || 'Falha ao importar o arquivo .glb.', 'error');
  }
});

document.getElementById('btn-restore-glb').addEventListener('click', async () => {
  auraAudio.playClick();
  const car = CARS.find(c => c.id === state.selectedCarId) || CARS[0];
  try {
    await restoreOriginalCarModel(car.id);
    refreshGlbTuningUI(car.id);
    updateHeroInfo(car, false);
    renderCatalog();
    setGlbStatus('Modelo original restaurado com sucesso!', 'success');
  } catch (err) {
    setGlbStatus(`Erro ao restaurar: ${err.message || err}`, 'error');
  }
});

// --- 5. Modo História ---
let pendingChapter = null;
function renderStory() {
  const grid = document.getElementById('story-grid');
  grid.innerHTML = '';
  for (const ch of STORY_CHAPTERS) {
    const done = state.completedChapters.includes(ch.id);
    const card = document.createElement('div');
    card.className = `story-card${done ? ' completed' : ''}`;
    card.innerHTML = `
      <div class="story-ch">CAPÍTULO ${ch.number} ${done ? '• ✔ CONCLUÍDO' : ''}</div>
      <h3>${ch.title}</h3>
      <p>${ch.objective}</p>
      <div class="card-sub">Recompensa: ${ch.reward}</div>
      <button class="btn-primary" style="margin-top:8px;">▶ JOGAR CAPÍTULO</button>
    `;
    card.querySelector('button').onclick = () => openCutscene(ch);
    grid.appendChild(card);
  }
}

function openCutscene(ch) {
  auraAudio.playClick();
  pendingChapter = ch;
  document.getElementById('cs-chapter').textContent = `CAPÍTULO ${ch.number}`;
  document.getElementById('cs-title').textContent = ch.title;
  document.getElementById('cs-speaker').textContent = ch.speaker;
  document.getElementById('cs-quote').textContent = `"${ch.quote}"`;
  document.getElementById('cs-objective').textContent = `Objetivo: ${ch.objective}`;
  document.getElementById('cutscene-modal').classList.remove('hidden');
}

document.getElementById('btn-cs-cancel').onclick = () => {
  document.getElementById('cutscene-modal').classList.add('hidden');
};
document.getElementById('btn-cs-start').onclick = () => {
  document.getElementById('cutscene-modal').classList.add('hidden');
  if (!pendingChapter) return;
  const ch = pendingChapter;
  const car = CARS.find(c => c.id === ch.carId) || CARS[0];
  launchRace({
    mode: 'story',
    carDef: car,
    carCustom: getCarCustom(car.id),
    trackId: ch.trackId,
    laps: ch.laps,
    rivalsCount: ch.rivals,
    police: ch.police,
    onFinish: (won) => {
      if (won && !state.completedChapters.includes(ch.id)) {
        state.completedChapters.push(ch.id);
        saveState();
      }
    }
  });
};

// --- 6. Configurações ---
function syncSettingsUI() {
  const qMode = state.settings.qualityMode || 'medium';
  document.getElementById('cfg-quality').value = qMode;
  document.getElementById('cfg-resolution').value = state.settings.resolution;
  document.getElementById('cfg-resolution').disabled = qMode === 'very-low';
  document.getElementById('cfg-particles').checked = state.settings.particles;
  document.getElementById('cfg-police-free').checked = state.settings.policeFree;
  document.getElementById('cfg-laps').value = String(state.settings.laps);
  document.getElementById('cfg-volume').value = String(state.settings.volume);
  document.getElementById('menu-res-pill').textContent =
    qMode === 'very-low'
      ? 'Muito Baixo • 75% • 30 FPS'
      : `Res: ${state.settings.resolution === 'native' ? 'Nativa' : state.settings.resolution}`;
  if (heroRenderer) {
    heroRenderer.setPixelRatio(qMode === 'very-low' ? 0.75 : 1);
  }
  auraAudio.setVolume(state.settings.volume / 100);
}

['cfg-quality', 'cfg-resolution', 'cfg-particles', 'cfg-police-free', 'cfg-laps', 'cfg-volume'].forEach(id => {
  document.getElementById(id).addEventListener('change', () => {
    state.settings.qualityMode = document.getElementById('cfg-quality').value;
    state.settings.resolution = document.getElementById('cfg-resolution').value;
    state.settings.particles = document.getElementById('cfg-particles').checked;
    state.settings.policeFree = document.getElementById('cfg-police-free').checked;
    state.settings.laps = Number(document.getElementById('cfg-laps').value);
    state.settings.volume = Number(document.getElementById('cfg-volume').value);
    saveState();
    syncSettingsUI();
  });
});

// Preenche seletor de pista do Online
const onlineTrackSel = document.getElementById('online-track');
for (const t of TRACKS) {
  const opt = document.createElement('option');
  opt.value = t.id;
  opt.textContent = t.name;
  onlineTrackSel.appendChild(opt);
}

// --- 7. Modo Online (WebSocket Multiplayer) ---
let ws = null;
let myClientId = null;
let currentRoom = null;

function connectOnlineSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const statusEl = document.getElementById('online-status-msg');
  statusEl.textContent = 'Conectando ao servidor AURA Online...';

  ws = new WebSocket(`${proto}//${location.host}`);
  ws.onopen = () => {
    statusEl.textContent = 'Conectado! Crie uma sala ou entre com o código.';
    ws.send(JSON.stringify({ type: 'list_rooms' }));
  };
  ws.onclose = () => {
    statusEl.textContent = 'Desconectado do servidor.';
    ws = null;
  };
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.type === 'welcome') {
      myClientId = msg.clientId;
    } else if (msg.type === 'rooms_list') {
      renderRoomsList(msg.rooms);
    } else if (msg.type === 'room_joined' || msg.type === 'room_update') {
      if (msg.clientId) myClientId = msg.clientId;
      currentRoom = msg.room;
      renderLobby(currentRoom);
    } else if (msg.type === 'error') {
      statusEl.textContent = `⚠ ${msg.message}`;
    } else if (msg.type === 'race_start') {
      currentRoom = msg.room;
      startOnlineRace(currentRoom);
    } else if (msg.type === 'peer_state') {
      engine.receivePeerState(msg);
    } else if (msg.type === 'peer_finish') {
      engine.receivePeerFinish(msg);
    }
  };
}

function renderRoomsList(rooms) {
  if (currentRoom) return;
  const listEl = document.getElementById('rooms-list');
  if (!rooms.length) {
    listEl.innerHTML = '<div style="color:#94a3b8;font-size:0.84rem;">Nenhuma sala aberta no momento. Crie uma!</div>';
    return;
  }
  listEl.innerHTML = '';
  for (const r of rooms) {
    const tr = TRACKS.find(t => t.id === r.trackId)?.name || r.trackId;
    const item = document.createElement('div');
    item.className = 'room-item';
    item.innerHTML = `
      <div>
        <strong>${r.code}</strong> • ${tr}
        <div class="card-sub">${r.playersCount}/${r.maxPlayers} jogadores • ${r.laps} voltas</div>
      </div>
      <button class="btn-secondary small-btn">Entrar</button>
    `;
    item.querySelector('button').onclick = () => joinRoomByCode(r.code);
    listEl.appendChild(item);
  }
}

function renderLobby(room) {
  document.getElementById('rooms-list').classList.add('hidden');
  document.getElementById('active-lobby').classList.remove('hidden');
  document.getElementById('lobby-code').textContent = room.code;
  const trName = TRACKS.find(t => t.id === room.trackId)?.name || room.trackId;
  document.getElementById('lobby-meta').textContent = `${trName} • ${room.laps} voltas • ${room.players.length}/${room.maxPlayers}`;

  const playersEl = document.getElementById('lobby-players');
  playersEl.innerHTML = room.players.map(p => {
    const carName = CARS.find(c => c.id === p.carId)?.name || p.carId;
    const isHost = p.id === room.hostId;
    return `
      <div class="lobby-player">
        <span>${isHost ? '👑 ' : ''}${p.name} <small style="color:#94a3b8">(${carName})</small></span>
        <span style="color:${p.ready ? '#22c55e' : '#f59e0b'}">${p.ready ? 'Pronto' : 'Aguardando'}</span>
      </div>
    `;
  }).join('');

  const startBtn = document.getElementById('btn-lobby-start');
  if (room.hostId === myClientId) startBtn.classList.remove('hidden');
  else startBtn.classList.add('hidden');
}

function joinRoomByCode(code) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const custom = getCarCustom(state.selectedCarId);
  ws.send(JSON.stringify({
    type: 'join_room',
    code,
    name: document.getElementById('online-name').value || 'Piloto',
    carId: state.selectedCarId,
    color: custom.color,
    wheelColor: custom.wheelColor
  }));
}

document.getElementById('btn-create-room').onclick = () => {
  connectOnlineSocket();
  const custom = getCarCustom(state.selectedCarId);
  const trySend = () => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({
        type: 'create_room',
        name: document.getElementById('online-name').value || 'Piloto',
        carId: state.selectedCarId,
        color: custom.color,
        wheelColor: custom.wheelColor,
        maxPlayers: Number(document.getElementById('online-max-players').value),
        laps: Number(document.getElementById('online-laps').value),
        trackId: document.getElementById('online-track').value
      }));
    } else {
      setTimeout(trySend, 150);
    }
  };
  trySend();
};

document.getElementById('btn-join-room').onclick = () => {
  joinRoomByCode(document.getElementById('join-code-input').value);
};

document.getElementById('btn-refresh-rooms').onclick = () => {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'list_rooms' }));
};

document.getElementById('btn-lobby-ready').onclick = () => {
  if (!ws || !currentRoom) return;
  const me = currentRoom.players.find(p => p.id === myClientId);
  ws.send(JSON.stringify({ type: 'update_player', ready: !(me?.ready) }));
};

document.getElementById('btn-lobby-start').onclick = () => {
  if (ws && currentRoom) ws.send(JSON.stringify({ type: 'start_race' }));
};

document.getElementById('btn-lobby-leave').onclick = () => {
  if (ws) ws.send(JSON.stringify({ type: 'leave_room' }));
  currentRoom = null;
  document.getElementById('active-lobby').classList.add('hidden');
  document.getElementById('rooms-list').classList.remove('hidden');
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'list_rooms' }));
};

function startOnlineRace(room) {
  const carDef = CARS.find(c => c.id === state.selectedCarId) || CARS[0];
  launchRace({
    mode: 'online',
    carDef,
    carCustom: getCarCustom(carDef.id),
    trackId: room.trackId,
    laps: room.laps,
    rivalsCount: 0,
    police: false,
    onlinePlayers: room.players,
    localClientId: myClientId,
    onlineSendFn: (payload) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'race_state', ...payload }));
      }
    },
    onlineFinishFn: (time) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'race_finish', time }));
      }
    }
  });
}

// --- 8. Engine da Corrida ---
const raceScreenEl = document.getElementById('race-screen');
const engine = new AuraRaceEngine(document.getElementById('game-canvas'), exitRaceToMenu);
let lastRaceArgs = null;

function launchRace(args) {
  lastRaceArgs = args;
  engine.onFinishCallback = args.onFinish || null;
  mainMenuEl.classList.add('hidden');
  raceScreenEl.classList.remove('hidden');

  engine.startRace({
    ...args,
    resolution: state.settings.resolution,
    qualityMode: state.settings.qualityMode || 'medium',
    particles: state.settings.particles
  });
}

function exitRaceToMenu() {
  engine.stop();
  raceScreenEl.classList.add('hidden');
  mainMenuEl.classList.remove('hidden');
  if (state.activeTab === 'historia') renderStory();
}

document.getElementById('btn-hero-race').addEventListener('click', () => {
  auraAudio.playClick();
  const carDef = CARS.find(c => c.id === state.selectedCarId) || CARS[0];
  launchRace({
    mode: 'quick',
    carDef,
    carCustom: getCarCustom(carDef.id),
    trackId: state.selectedTrackId,
    laps: state.settings.laps,
    rivalsCount: 3,
    police: state.settings.policeFree
  });
});

document.getElementById('btn-hud-pause').onclick = () => engine.togglePause();
document.getElementById('btn-race-resume').onclick = () => engine.togglePause();
document.getElementById('btn-race-restart').onclick = () => {
  if (lastRaceArgs) launchRace(lastRaceArgs);
};
document.getElementById('btn-race-exit').onclick = exitRaceToMenu;

// Inicialização
syncSettingsUI();
initCustomVehicles().then(() => {
  const currentCar = CARS.find(c => c.id === state.selectedCarId) || CARS[0];
  updateHeroInfo(currentCar, false);
  if (!mainMenuEl.classList.contains('hidden')) {
    renderCatalog();
  }
});

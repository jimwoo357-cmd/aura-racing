import * as THREE from '/vendor/three/three.module.js';
import { CARS, TRACKS } from './data.js';
import { createCarMesh } from './carMesh.js';
import { buildTrack } from './trackBuilder.js';
import { auraAudio } from './audio.js';

const CAMERA_MODES = ['Traseira Perto', 'Traseira Longe', 'Capô', 'Dentro do Carro'];

export class AuraRaceEngine {
  constructor(canvas, onExitCallback) {
    this.canvas = canvas;
    this.onExit = onExitCallback;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(1);

    this.scene = null;
    this.camera = null;
    this.track = null;
    this.running = false;
    this.paused = false;
    this.rafId = null;

    this.keys = {};
    this.camModeIdx = 0;
    this.camPos = new THREE.Vector3();
    this.camLook = new THREE.Vector3();

    this.player = null;
    this.rivals = [];
    this.policeCars = [];
    this.onlinePeers = new Map(); // id -> { mesh, targetPos, targetRy, ... }

    this.config = {
      resolution: '480x270',
      qualityMode: 'medium',
      particles: true,
      laps: 3,
      police: true
    };

    this.mode = 'quick'; // 'quick' | 'story' | 'online'
    this.onlineSendFn = null;
    this.onlineFinishFn = null;
    this.lastNetSend = 0;

    this.raceTime = 0;
    this.countdown = 3.5;
    this.finished = false;
    this.evadeProgress = 65;
    this.fpsFrames = 0;
    this.fpsTimer = 0;

    this._bindEvents();
  }

  _bindEvents() {
    this._onKeyDown = (e) => {
      const k = e.key.toLowerCase();
      this.keys[k] = true;
      if (!this.running) return;

      if (k === 'c') {
        this.camModeIdx = (this.camModeIdx + 1) % CAMERA_MODES.length;
        document.getElementById('hud-cam').textContent = `Câmera [C]: ${CAMERA_MODES[this.camModeIdx]}`;
        auraAudio.playClick();
      } else if (k === 'r' && this.player) {
        this._respawnPlayer();
      } else if (k === 'escape' || k === 'p') {
        this.togglePause();
      }
    };
    this._onKeyUp = (e) => {
      this.keys[e.key.toLowerCase()] = false;
    };
    this._onResize = () => {
      if (!this.running) return;
      if (this.config.qualityMode === 'very-low' || this.config.resolution === 'native') {
        this.applyResolution(this.config.resolution, this.config.qualityMode);
      }
    };
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('resize', this._onResize);
  }

  applyResolution(resPreset, qualityMode = this.config.qualityMode) {
    this.config.resolution = resPreset;
    this.config.qualityMode = qualityMode;
    this.renderer.shadowMap.enabled = false;

    let w, h;
    if (qualityMode === 'very-low') {
      // 75% da resolução da tela (pixelRatio 0.75), esticado via CSS
      this.renderer.setPixelRatio(0.75);
      w = Math.max(320, window.innerWidth);
      h = Math.max(180, window.innerHeight);
    } else {
      this.renderer.setPixelRatio(1);
      if (resPreset === 'native') {
        w = Math.max(320, window.innerWidth);
        h = Math.max(180, window.innerHeight);
      } else {
        const parts = resPreset.split('x').map(Number);
        w = parts[0] || 480;
        h = parts[1] || 270;
      }
    }
    this.renderer.setSize(w, h, false);
    if (this.camera) {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
  }

  startRace({
    mode = 'quick',
    carDef,
    carCustom = {},
    trackId = 'night-city',
    laps = 3,
    rivalsCount = 3,
    police = true,
    resolution = '480x270',
    qualityMode = 'medium',
    particles = true,
    onlinePlayers = [],
    localClientId = null,
    onlineSendFn = null,
    onlineFinishFn = null
  }) {
    this.stop();
    this.mode = mode;
    const isVeryLow = qualityMode === 'very-low';
    const effectiveParticles = isVeryLow ? false : particles;
    this.config = { resolution, qualityMode, particles: effectiveParticles, laps, police };
    this.onlineSendFn = onlineSendFn;
    this.onlineFinishFn = onlineFinishFn;
    this.localClientId = localClientId;

    const trackDef = TRACKS.find(t => t.id === trackId) || TRACKS[0];
    this.trackDef = trackDef;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.4, isVeryLow ? 185 : 520);
    this.applyResolution(resolution, qualityMode);

    this.track = buildTrack(this.scene, trackDef, effectiveParticles, qualityMode);

    // Rain overlay (desligado no Muito Baixo)
    const rainEl = document.getElementById('rain-overlay');
    if (trackDef.theme === 'rain' && effectiveParticles) rainEl.classList.remove('hidden');
    else rainEl.classList.add('hidden');

    // Spawn Jogador
    const startSample = this.track.samples[0];
    const startYaw = Math.atan2(startSample.tangent.x, startSample.tangent.z);

    const playerMesh = createCarMesh(carDef, carCustom, false);
    const gridOffset = mode === 'online'
      ? Math.max(0, onlinePlayers.findIndex(p => p.id === localClientId))
      : 0;

    const spawnPos = this._getGridPosition(gridOffset, startSample);
    playerMesh.position.copy(spawnPos);
    playerMesh.rotation.y = startYaw;
    this.scene.add(playerMesh);

    const upg = carCustom.upgrades || { engine: 1, turbo: 1, nitro: 1, handling: 1 };
    const topSpeed = 52 + (carDef.stats.speed * 0.28) + (upg.engine * 2.5);
    const accel = 26 + (carDef.stats.accel * 0.18) + (upg.turbo * 1.8);
    const handling = 2.1 + (carDef.stats.handling * 0.012) + (upg.handling * 0.09);
    const nitroCap = 100 + (upg.nitro * 12);

    this.player = {
      mesh: playerMesh,
      pos: spawnPos.clone(),
      ry: startYaw,
      speed: 0,
      topSpeed,
      accel,
      handling,
      nitro: nitroCap,
      nitroMax: nitroCap,
      usingNitro: false,
      lap: 1,
      lastSampleIdx: 0,
      passedHalf: false,
      progress: 0,
      finished: false,
      finishTime: 0
    };

    // Inicializa câmera atrás do carro
    this.camModeIdx = 0;
    document.getElementById('hud-cam').textContent = `Câmera [C]: ${CAMERA_MODES[0]}`;
    this._snapCameraBehindPlayer();

    // Rivais IA (Offline / História)
    this.rivals = [];
    if (mode !== 'online') {
      for (let i = 0; i < rivalsCount; i++) {
        const rCar = CARS[(i * 3 + 1) % CARS.length];
        const rMesh = createCarMesh(rCar, { color: rCar.defaultColor }, false);
        const rPos = this._getGridPosition(i + 1, startSample);
        rMesh.position.copy(rPos);
        rMesh.rotation.y = startYaw;
        this.scene.add(rMesh);
        this.rivals.push({
          name: rCar.name,
          mesh: rMesh,
          pos: rPos.clone(),
          ry: startYaw,
          sampleFloat: (this.track.totalSegments - 2 - i) % this.track.totalSegments,
          laneOffset: (i % 2 === 0 ? -3.5 : 3.5),
          baseSpeed: topSpeed * (0.85 + i * 0.04),
          speed: 0,
          lap: 1,
          progress: 0,
          finished: false,
          finishTime: 0
        });
      }
    }

    // Polícia (História ou Corrida Rápida com polícia ativada)
    this.policeCars = [];
    const policeHud = document.getElementById('police-hud');
    if (police && mode !== 'online') {
      policeHud.classList.remove('hidden');
      this.evadeProgress = 65;
      const pCount = mode === 'story' ? 2 : 1;
      for (let i = 0; i < pCount; i++) {
        const pMesh = createCarMesh(null, {}, true);
        const pSample = this.track.samples[(18 + i * 35) % this.track.totalSegments];
        pMesh.position.copy(pSample.pos);
        this.scene.add(pMesh);
        this.policeCars.push({
          mesh: pMesh,
          pos: pSample.pos.clone(),
          ry: 0,
          speed: topSpeed * 0.88
        });
      }
    } else {
      policeHud.classList.add('hidden');
    }

    // Jogadores Online (cada um com seu próprio carro; câmera fica só no jogador local!)
    this.onlinePeers.clear();
    if (mode === 'online') {
      for (let i = 0; i < onlinePlayers.length; i++) {
        const op = onlinePlayers[i];
        if (op.id === localClientId) continue;
        const cDef = CARS.find(c => c.id === op.carId) || CARS[0];
        const oMesh = createCarMesh(cDef, { color: op.color, wheelColor: op.wheelColor }, false);
        const oPos = this._getGridPosition(i, startSample);
        oMesh.position.copy(oPos);
        oMesh.rotation.y = startYaw;
        this.scene.add(oMesh);
        this.onlinePeers.set(op.id, {
          id: op.id,
          name: op.name,
          mesh: oMesh,
          targetPos: oPos.clone(),
          targetRy: startYaw,
          lap: 1,
          progress: 0,
          finished: false,
          finishTime: 0
        });
      }
    }

    // Reset estado da corrida
    this.raceTime = 0;
    this.countdown = 3.2;
    this.finished = false;
    this.paused = false;
    this.running = true;

    document.getElementById('race-modal').classList.add('hidden');
    document.getElementById('countdown-overlay').classList.remove('hidden');
    auraAudio.startRaceAudio();

    this.lastFrameTime = performance.now();
    this._loop(this.lastFrameTime);
  }

  _getGridPosition(index, startSample) {
    const row = Math.floor(index / 2);
    const col = index % 2 === 0 ? -3.4 : 3.4;
    const pos = startSample.pos.clone();
    pos.addScaledVector(startSample.right, col);
    pos.addScaledVector(startSample.tangent, -row * 7.5 - 2);
    return pos;
  }

  _respawnPlayer() {
    const { index } = this.track.getClosestSampleIndex(this.player.pos);
    const s = this.track.samples[index];
    this.player.pos.copy(s.pos);
    this.player.ry = Math.atan2(s.tangent.x, s.tangent.z);
    this.player.speed *= 0.25;
  }

  _snapCameraBehindPlayer() {
    const forward = new THREE.Vector3(Math.sin(this.player.ry), 0, Math.cos(this.player.ry));
    this.camPos.copy(this.player.pos).addScaledVector(forward, -8.5).add(new THREE.Vector3(0, 3.2, 0));
    this.camLook.copy(this.player.pos).addScaledVector(forward, 8);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  receivePeerState(data) {
    const peer = this.onlinePeers.get(data.id);
    if (!peer) return;
    peer.targetPos.set(data.x, data.y || 0, data.z);
    peer.targetRy = data.ry;
    peer.lap = data.lap || 1;
    peer.progress = data.pr || 0;
  }

  receivePeerFinish(data) {
    const peer = this.onlinePeers.get(data.id);
    if (peer) {
      peer.finished = true;
      peer.finishTime = data.time;
    }
  }

  togglePause() {
    if (this.finished) return;
    this.paused = !this.paused;
    const modal = document.getElementById('race-modal');
    if (this.paused) {
      document.getElementById('race-modal-title').textContent = 'CORRIDA PAUSADA';
      document.getElementById('race-modal-sub').textContent = this.trackDef.name;
      document.getElementById('race-results-list').innerHTML = '';
      document.getElementById('btn-race-resume').classList.remove('hidden');
      modal.classList.remove('hidden');
    } else {
      modal.classList.add('hidden');
      this.lastFrameTime = performance.now();
    }
  }

  stop() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    auraAudio.stopRaceAudio();
    document.getElementById('speed-lines').style.opacity = '0';
  }

  _loop(now) {
    if (!this.running) return;
    this.rafId = requestAnimationFrame((t) => this._loop(t));

    // Limite de 30 FPS no modo Muito Baixo para estabilidade e menor aquecimento
    if (this.config.qualityMode === 'very-low') {
      if (now - this.lastFrameTime < 32.5) return;
    }

    const dt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    // FPS counter
    this.fpsFrames++;
    this.fpsTimer += dt;
    if (this.fpsTimer >= 0.5) {
      document.getElementById('hud-fps').textContent = Math.round(this.fpsFrames / this.fpsTimer);
      this.fpsFrames = 0;
      this.fpsTimer = 0;
    }

    if (this.paused) return;

    // Contagem regressiva
    if (this.countdown > 0) {
      const prevCeil = Math.ceil(this.countdown);
      this.countdown -= dt;
      const newCeil = Math.ceil(this.countdown);
      const cdEl = document.getElementById('countdown-overlay');
      if (newCeil !== prevCeil && newCeil > 0) auraAudio.playBeep(520, 0.12);
      if (this.countdown <= 0) {
        cdEl.textContent = 'VAI!';
        auraAudio.playBeep(880, 0.25);
        setTimeout(() => cdEl.classList.add('hidden'), 650);
      } else {
        cdEl.textContent = String(newCeil);
      }
      this._updateCamera(dt, 0);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (!this.finished) {
      this.raceTime += dt;
      this._updatePlayer(dt);
      this._updateRivals(dt);
      this._updatePolice(dt);
      this._updateOnlinePeers(dt, now);
    }

    this._updateCamera(dt, this.raceTime);
    this._updateHUD();
    this._drawMinimap();

    const speedNorm = Math.min(1, Math.abs(this.player.speed) / this.player.topSpeed);
    auraAudio.updateRaceAudio(speedNorm, this.player.usingNitro, this.policeCars.length > 0, this.raceTime);

    this.renderer.render(this.scene, this.camera);
  }

  _updatePlayer(dt) {
    const p = this.player;
    const up = this.keys['w'] || this.keys['arrowup'];
    const down = this.keys['s'] || this.keys['arrowdown'];
    const left = this.keys['a'] || this.keys['arrowleft'];
    const right = this.keys['d'] || this.keys['arrowright'];
    const handbrake = this.keys[' '];
    const nitroKey = this.keys['shift'] || this.keys['n'];

    // Nitro
    p.usingNitro = Boolean(nitroKey && p.nitro > 1 && up);
    if (p.usingNitro) {
      p.nitro = Math.max(0, p.nitro - 26 * dt);
    } else {
      p.nitro = Math.min(p.nitroMax, p.nitro + 6.5 * dt);
    }

    const maxSpd = p.topSpeed * (p.usingNitro ? 1.32 : 1.0);
    const grip = this.trackDef.grip;

    if (up) {
      p.speed += p.accel * (p.usingNitro ? 1.65 : 1.0) * grip * dt;
    } else if (down) {
      p.speed -= p.accel * 1.45 * dt;
    } else {
      p.speed *= Math.pow(0.48, dt);
    }

    if (handbrake) {
      p.speed *= Math.pow(0.6, dt);
    }

    p.speed = Math.max(-18, Math.min(maxSpd, p.speed));

    // Direção
    const speedFactor = Math.min(1, Math.abs(p.speed) / 14);
    const steerSign = p.speed >= -0.5 ? 1 : -1;
    const turnRate = p.handling * (handbrake ? 1.42 : 1.0) * speedFactor * steerSign;
    if (left) p.ry += turnRate * dt;
    if (right) p.ry -= turnRate * dt;

    // Movimento
    p.pos.x += Math.sin(p.ry) * p.speed * dt;
    p.pos.z += Math.cos(p.ry) * p.speed * dt;

    // Limite da pista (mantém dentro das barreiras com leve desaceleração)
    const { index, distSq } = this.track.getClosestSampleIndex(p.pos);
    const s = this.track.samples[index];
    const maxOffset = this.track.roadHalfWidth + 1.8;
    if (distSq > maxOffset * maxOffset) {
      const dist = Math.sqrt(distSq);
      const dx = (p.pos.x - s.pos.x) / dist;
      const dz = (p.pos.z - s.pos.z) / dist;
      p.pos.x = s.pos.x + dx * maxOffset;
      p.pos.z = s.pos.z + dz * maxOffset;
      p.speed *= 0.88;
    }

    p.mesh.position.copy(p.pos);
    p.mesh.rotation.y = p.ry;

    // Gira as rodas
    const wheelSpin = p.speed * dt * 2.2;
    for (const w of p.mesh.userData.wheels || []) {
      w.rotation.x += wheelSpin;
    }

    // Progresso de voltas
    const total = this.track.totalSegments;
    if (index > total * 0.4 && index < total * 0.7) {
      p.passedHalf = true;
    }
    if (p.lastSampleIdx > total * 0.8 && index < total * 0.2 && p.passedHalf) {
      p.lap++;
      p.passedHalf = false;
      auraAudio.playBeep(740, 0.18);
      if (p.lap > this.config.laps) {
        p.finished = true;
        p.finishTime = this.raceTime;
        this.finished = true;
        if (this.onlineFinishFn) this.onlineFinishFn(this.raceTime);
        this._showFinishModal(true, 'CORRIDA CONCLUÍDA!');
      }
    }
    p.lastSampleIdx = index;
    p.progress = (p.lap - 1) + index / total;
  }

  _updateRivals(dt) {
    const total = this.track.totalSegments;
    for (const r of this.rivals) {
      if (r.finished) continue;
      r.sampleFloat += (r.baseSpeed / 7.5) * dt;
      if (r.sampleFloat >= total) {
        r.sampleFloat -= total;
        r.lap++;
        if (r.lap > this.config.laps) {
          r.finished = true;
          r.finishTime = this.raceTime;
        }
      }
      const idx = Math.floor(r.sampleFloat) % total;
      const s = this.track.samples[idx];
      const target = s.pos.clone().addScaledVector(s.right, r.laneOffset);
      r.pos.lerp(target, 0.18);
      r.ry = Math.atan2(s.tangent.x, s.tangent.z);
      r.mesh.position.copy(r.pos);
      r.mesh.rotation.y = r.ry;
      r.progress = (r.lap - 1) + r.sampleFloat / total;
    }
  }

  _updatePolice(dt) {
    if (this.policeCars.length === 0) return;
    let minDist = Infinity;

    for (const cop of this.policeCars) {
      const toPlayer = new THREE.Vector3().subVectors(this.player.pos, cop.pos);
      const dist = toPlayer.length();
      if (dist < minDist) minDist = dist;

      const targetYaw = Math.atan2(toPlayer.x, toPlayer.z);
      cop.ry = targetYaw;
      const spd = dist > 25 ? cop.speed * 1.06 : cop.speed * 0.94;
      cop.pos.x += Math.sin(cop.ry) * spd * dt;
      cop.pos.z += Math.cos(cop.ry) * spd * dt;

      cop.mesh.position.copy(cop.pos);
      cop.mesh.rotation.y = cop.ry;

      // Giroflex piscando
      const flash = Math.sin(this.raceTime * 14) > 0;
      if (cop.mesh.userData.sirenRed) {
        cop.mesh.userData.sirenRed.visible = flash;
        cop.mesh.userData.sirenBlue.visible = !flash;
      }
    }

    // Barra de fuga / prisão
    if (minDist < 10) {
      this.evadeProgress -= 24 * dt;
      document.getElementById('police-status-text').textContent = 'CUIDADO! VIATURA ENCOSTANDO!';
    } else if (minDist > 38) {
      this.evadeProgress = Math.min(100, this.evadeProgress + 10 * dt);
      document.getElementById('police-status-text').textContent = 'DISTANCIANDO DA POLÍCIA...';
    } else {
      document.getElementById('police-status-text').textContent = 'PERSEGUIÇÃO ATIVA!';
    }

    document.getElementById('evade-bar-fill').style.width = `${Math.max(0, Math.min(100, this.evadeProgress))}%`;

    if (this.evadeProgress <= 0 && !this.finished) {
      this.finished = true;
      this._showFinishModal(false, 'PRESO PELA POLÍCIA!');
    }
  }

  _updateOnlinePeers(dt, now) {
    if (this.mode !== 'online') return;
    if (this.onlineSendFn && now - this.lastNetSend > 50) {
      this.lastNetSend = now;
      this.onlineSendFn({
        x: Number(this.player.pos.x.toFixed(2)),
        y: Number(this.player.pos.y.toFixed(2)),
        z: Number(this.player.pos.z.toFixed(2)),
        ry: Number(this.player.ry.toFixed(3)),
        sp: Math.round(this.player.speed),
        ni: this.player.usingNitro ? 1 : 0,
        lap: this.player.lap,
        pr: Number(this.player.progress.toFixed(3))
      });
    }

    for (const peer of this.onlinePeers.values()) {
      peer.mesh.position.lerp(peer.targetPos, Math.min(1, dt * 12));
      peer.mesh.rotation.y = peer.targetRy;
    }
  }

  _updateCamera(dt, t) {
    const p = this.player;
    const forward = new THREE.Vector3(Math.sin(p.ry), 0, Math.cos(p.ry));
    const right = new THREE.Vector3(Math.cos(p.ry), 0, -Math.sin(p.ry));
    const speedRatio = Math.min(1, Math.abs(p.speed) / p.topSpeed);

    const mode = this.camModeIdx; // 0: Traseira Perto, 1: Traseira Longe, 2: Capô, 3: Dentro
    const nitroPull = p.usingNitro ? 2.4 : 0;
    const speedBob = Math.sin(t * 22) * 0.045 * speedRatio;
    const nitroShakeX = p.usingNitro ? (Math.random() - 0.5) * 0.18 : 0;
    const nitroShakeY = p.usingNitro ? (Math.random() - 0.5) * 0.14 : 0;

    let targetPos, targetLook, targetFov = 66;

    if (mode === 0) {
      // Traseira Perto (bem no meio da tela, acompanha curvas + afasta no nitro)
      targetPos = p.pos.clone()
        .addScaledVector(forward, -(7.6 + nitroPull))
        .add(new THREE.Vector3(nitroShakeX, 2.9 + speedBob + nitroShakeY, 0));
      targetLook = p.pos.clone().addScaledVector(forward, 9).add(new THREE.Vector3(0, 1.1, 0));
      targetFov = p.usingNitro ? 82 : 66 + speedRatio * 7;
    } else if (mode === 1) {
      // Traseira Longe
      targetPos = p.pos.clone()
        .addScaledVector(forward, -(11.5 + nitroPull * 1.2))
        .add(new THREE.Vector3(nitroShakeX, 4.4 + speedBob + nitroShakeY, 0));
      targetLook = p.pos.clone().addScaledVector(forward, 10).add(new THREE.Vector3(0, 1.0, 0));
      targetFov = p.usingNitro ? 84 : 68 + speedRatio * 7;
    } else if (mode === 2) {
      // Capô
      targetPos = p.pos.clone()
        .addScaledVector(forward, 1.15)
        .add(new THREE.Vector3(nitroShakeX * 0.4, 1.38 + speedBob * 0.5, 0));
      targetLook = p.pos.clone().addScaledVector(forward, 20).add(new THREE.Vector3(0, 1.0, 0));
      targetFov = p.usingNitro ? 86 : 72 + speedRatio * 6;
    } else {
      // Dentro do carro (Cockpit)
      targetPos = p.pos.clone()
        .addScaledVector(forward, 0.15)
        .addScaledVector(right, -0.28)
        .add(new THREE.Vector3(nitroShakeX * 0.3, 1.18 + speedBob * 0.4, 0));
      targetLook = p.pos.clone().addScaledVector(forward, 18).add(new THREE.Vector3(0, 1.05, 0));
      targetFov = p.usingNitro ? 82 : 70 + speedRatio * 5;
    }

    const lerpRate = mode >= 2 ? 0.55 : Math.min(1, dt * 11);
    this.camPos.lerp(targetPos, lerpRate);
    this.camLook.lerp(targetLook, Math.min(1, dt * 14));

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    if (Math.abs(this.camera.fov - targetFov) > 0.2) {
      this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, dt * 8);
      this.camera.updateProjectionMatrix();
    }

    // Efeito visual de velocidade no Nitro (desligado no Muito Baixo)
    const showSpeedLines = p.usingNitro && this.config.qualityMode !== 'very-low';
    document.getElementById('speed-lines').style.opacity = showSpeedLines ? '0.85' : '0';
  }

  _updateHUD() {
    const p = this.player;
    const kmh = Math.round(Math.abs(p.speed) * 4.1);
    document.getElementById('hud-speed').textContent = kmh;
    const gear = kmh < 5 ? 'N' : Math.min(6, Math.ceil(kmh / 55));
    document.getElementById('hud-gear').textContent = `${gear}ª`;
    document.getElementById('hud-nitro-fill').style.width = `${(p.nitro / p.nitroMax) * 100}%`;
    document.getElementById('hud-lap').textContent = `${Math.min(p.lap, this.config.laps)}/${this.config.laps}`;

    // Tempo
    const mins = Math.floor(this.raceTime / 60);
    const secs = (this.raceTime % 60).toFixed(1).padStart(4, '0');
    document.getElementById('hud-time').textContent = `${String(mins).padStart(2, '0')}:${secs}`;

    // Posição
    const all = [{ prog: p.progress }, ...this.rivals.map(r => ({ prog: r.progress })), ...Array.from(this.onlinePeers.values()).map(o => ({ prog: o.progress }))];
    const rank = all.filter(x => x.prog > p.progress).length + 1;
    document.getElementById('hud-pos').textContent = `${rank}/${all.length}`;
  }

  _drawMinimap() {
    const c = document.getElementById('minimap-canvas');
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);

    const samples = this.track.samples;
    const scale = 0.14;
    const cx = c.width / 2 - 5;
    const cy = c.height / 2 + 25;

    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    for (let i = 0; i < samples.length; i += 3) {
      const sx = cx + samples[i].pos.x * scale;
      const sy = cy + samples[i].pos.z * scale;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.stroke();

    // Rivais / Online
    ctx.fillStyle = '#f59e0b';
    for (const r of this.rivals) {
      ctx.beginPath();
      ctx.arc(cx + r.pos.x * scale, cy + r.pos.z * scale, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const o of this.onlinePeers.values()) {
      ctx.beginPath();
      ctx.arc(cx + o.mesh.position.x * scale, cy + o.mesh.position.z * scale, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // Polícia
    ctx.fillStyle = '#ef4444';
    for (const cop of this.policeCars) {
      ctx.beginPath();
      ctx.arc(cx + cop.pos.x * scale, cy + cop.pos.z * scale, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Jogador
    ctx.fillStyle = '#00d2ff';
    ctx.beginPath();
    ctx.arc(cx + this.player.pos.x * scale, cy + this.player.pos.z * scale, 4.2, 0, Math.PI * 2);
    ctx.fill();
  }

  _showFinishModal(won, title) {
    const modal = document.getElementById('race-modal');
    document.getElementById('race-modal-title').textContent = title;
    document.getElementById('race-modal-sub').textContent = `${this.trackDef.name} • Tempo: ${this.raceTime.toFixed(1)}s`;
    document.getElementById('btn-race-resume').classList.add('hidden');

    const rows = [{ name: 'Você', prog: this.player.progress, time: this.raceTime }];
    for (const r of this.rivals) rows.push({ name: r.name, prog: r.progress, time: r.finished ? r.finishTime : null });
    for (const o of this.onlinePeers.values()) rows.push({ name: o.name, prog: o.progress, time: o.finished ? o.finishTime : null });
    rows.sort((a, b) => b.prog - a.prog);

    const listEl = document.getElementById('race-results-list');
    listEl.innerHTML = rows.map((r, i) => `
      <div class="result-row">
        <strong>${i + 1}º — ${r.name}</strong>
        <span>${r.time ? r.time.toFixed(1) + 's' : 'Em pista'}</span>
      </div>
    `).join('');

    modal.classList.remove('hidden');
    if (this.onFinishCallback) this.onFinishCallback(won && rows[0].name === 'Você');
  }
}

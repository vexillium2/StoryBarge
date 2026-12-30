import {analyzeSpectralViseme, neutralViseme, VISEME_PRESETS} from './viseme.js';

const $ = id => document.getElementById(id);

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = String(Math.floor(s / 60)).padStart(2, '0');
  const r = String(s % 60).padStart(2, '0');
  return `${m}:${r}`;
}

/* ============================================================================
 * Audio Engine (Stereo ChannelSplitter for Theater + 3-Band Spectral Viseme)
 * ========================================================================== */
class DemoAudioEngine {
  constructor() {
    this.ctx = null;
    this.source = null;
    this.leftAnalyser = null;
    this.rightAnalyser = null;
    this.leftData = null;
    this.rightData = null;
    this.rightFreq = null;
    this.visemeState = neutralViseme();
    this.buffer = null;
    this.isStereoTheater = false;
    this.playing = false;
    this.startedAt = 0;
    this.pauseOffset = 0;
    this.onEnded = null;
  }

  createCtx() {
    if (!this.ctx) this.ctx = new AudioContext();
    return this.ctx;
  }

  ensureCtx() {
    this.createCtx();
    if (this.ctx.state !== 'running') return this.ctx.resume();
    return Promise.resolve();
  }

  async loadUrl(url, isStereoTheater) {
    this.stop(true);
    this.createCtx();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`音频加载失败 (${res.status}): ${url}`);
    const arr = await res.arrayBuffer();
    this.buffer = await this.ctx.decodeAudioData(arr);
    this.isStereoTheater = Boolean(isStereoTheater && this.buffer.numberOfChannels >= 2);
    this.pauseOffset = 0;
    return this.buffer.duration;
  }

  play(offsetSec = this.pauseOffset) {
    if (!this.buffer || !this.ctx) return;
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    this.stopSourceOnly();
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;

    const rAn = this.ctx.createAnalyser();
    rAn.fftSize = 512;
    rAn.smoothingTimeConstant = 0.45;
    const lAn = this.ctx.createAnalyser();
    lAn.fftSize = 256;

    if (this.isStereoTheater) {
      const splitter = this.ctx.createChannelSplitter(2);
      src.connect(splitter);
      splitter.connect(lAn, 0); // L = Male User
      splitter.connect(rAn, 1); // R = Closure AI
      src.connect(this.ctx.destination);
    } else {
      src.connect(rAn);
      src.connect(this.ctx.destination);
    }

    this.leftAnalyser = lAn;
    this.rightAnalyser = rAn;
    this.leftData = new Float32Array(lAn.fftSize);
    this.rightData = new Float32Array(rAn.fftSize);
    this.rightFreq = new Uint8Array(rAn.frequencyBinCount);
    this.visemeState = neutralViseme();

    const startOffset = clamp(offsetSec, 0, Math.max(0, this.buffer.duration - 0.05));
    this.pauseOffset = startOffset;
    this.startedAt = this.ctx.currentTime - startOffset;
    this.playing = true;
    this.source = src;
    src.onended = () => {
      if (this.source !== src) return;
      this.playing = false;
      this.pauseOffset = 0;
      this.onEnded?.();
    };
    src.start(0, startOffset);
  }

  pause() {
    if (!this.playing || !this.ctx) return;
    this.pauseOffset = this.currentTimeSec();
    this.stopSourceOnly();
    this.playing = false;
  }

  stopSourceOnly() {
    if (this.source) {
      const s = this.source;
      this.source = null;
      try { s.stop(); } catch {}
      try { s.disconnect(); } catch {}
    }
  }

  stop(clearBuffer = false) {
    this.stopSourceOnly();
    this.playing = false;
    this.pauseOffset = 0;
    if (clearBuffer) this.buffer = null;
  }

  currentTimeSec() {
    if (!this.buffer) return 0;
    if (this.playing && this.ctx) {
      return clamp(this.ctx.currentTime - this.startedAt, 0, this.buffer.duration);
    }
    return clamp(this.pauseOffset, 0, this.buffer.duration);
  }

  durationSec() {
    return this.buffer ? this.buffer.duration : 0;
  }

  sampleLevels(dtSec = 1 / 60) {
    if (!this.playing) {
      this.visemeState = neutralViseme();
      return {userRms: 0, aiRms: 0, viseme: this.visemeState};
    }
    let aiRmsRaw = 0;
    let userRmsRaw = 0;
    if (this.rightAnalyser && this.rightData) {
      this.rightAnalyser.getFloatTimeDomainData(this.rightData);
      let sum = 0;
      for (let i = 0; i < this.rightData.length; i++) sum += this.rightData[i] * this.rightData[i];
      aiRmsRaw = Math.sqrt(sum / this.rightData.length);
      if (this.rightFreq) this.rightAnalyser.getByteFrequencyData(this.rightFreq);
    }
    if (this.isStereoTheater && this.leftAnalyser && this.leftData) {
      this.leftAnalyser.getFloatTimeDomainData(this.leftData);
      let sum = 0;
      for (let i = 0; i < this.leftData.length; i++) sum += this.leftData[i] * this.leftData[i];
      userRmsRaw = Math.sqrt(sum / this.leftData.length);
    }
    const aiRms = clamp(aiRmsRaw * 7.5, 0, 1);
    const userRms = clamp(userRmsRaw * 7.0, 0, 1);
    this.visemeState = analyzeSpectralViseme(
      this.rightFreq,
      this.ctx?.sampleRate || 48000,
      aiRms,
      this.visemeState,
      dtSec
    );
    return {userRms, aiRms, viseme: this.visemeState};
  }
}

/* ============================================================================
 * Live2D Closure Rig Controller
 * ========================================================================== */
class Live2DClosureController {
  constructor(canvas) {
    this.canvas = canvas;
    this.app = null;
    this.model = null;
    this.ready = false;
    this.active = false;
    this.manual = {
      active: false,
      mouthOpen: 0,
      mouthForm: 0.05,
      eyeOpen: 1,
      angleX: 0,
      angleY: 0,
      hairAmp: 0.7,
    };
    this.nextBlinkAt = performance.now() + 2400;
    this.blinkPhase = -1;
    this.state = 'IDLE';
    this.interruptImpulse = 0;
    this.bcNodImpulse = 0;
    this.targetViseme = neutralViseme();
    this.lastCoreUpdateMs = performance.now();
    this.smoothState = {
      mouthOpen: 0,
      mouthForm: 0.05,
      cheekLift: 0,
      eyeSmile: 0,
      browY: 0,
    };
  }

  async init() {
    if (this.ready) return;
    if (!window.Live2DCubismCore || !window.PIXI?.live2d) {
      throw new Error('Live2D Cubism 4 运行库未加载');
    }
    const viewport = this.canvas.parentElement;
    this.app = new PIXI.Application({
      view: this.canvas,
      resizeTo: viewport,
      backgroundAlpha: 0,
      antialias: true,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      autoDensity: true,
    });
    this.model = await PIXI.live2d.Live2DModel.from('/assets/avatar.model3.json', {autoInteract: false});
    this.app.stage.addChild(this.model);
    const internal = this.model.internalModel;
    if (internal.eyeBlink) internal.eyeBlink.updateParameters = () => {};
    if (internal.breath) internal.breath.updateParameters = () => {};
    internal.on('beforeModelUpdate', () => this.applyCoreParameters());

    const baseW = this.model.width;
    const baseH = this.model.height;
    const fit = () => {
      if (!this.model) return;
      const w = viewport.clientWidth || 500;
      const h = viewport.clientHeight || 520;
      const scale = Math.min((w * 0.94) / baseW, (h * 0.96) / baseH);
      this.model.scale.set(scale);
      this.model.x = (w - baseW * scale) / 2;
      this.model.y = h * 0.03;
    };
    this.resizeObs = new ResizeObserver(fit);
    this.resizeObs.observe(viewport);
    fit();
    this.ready = true;
  }

  setState(nextState) {
    if (nextState !== this.state) {
      if (nextState === 'INTERRUPTED') this.interruptImpulse = 1.0;
      if (nextState === 'BACKCHANNEL_IGNORED') this.bcNodImpulse = 1.0;
    }
    this.state = nextState;
  }

  update(dtSec, nowMs, visemeInput) {
    if (!this.ready || !this.active || !this.model) return;
    this.targetViseme = typeof visemeInput === 'number'
      ? {...neutralViseme(), openness: visemeInput}
      : (visemeInput || neutralViseme());
  }

  applyCoreParameters() {
    if (!this.ready || !this.active || !this.model) return;
    const nowMs = performance.now();
    const dtSec = clamp((nowMs - this.lastCoreUpdateMs) / 1000, 0.001, 0.05);
    this.lastCoreUpdateMs = nowMs;

    const core = this.model.internalModel.coreModel;
    const t = nowMs / 1000;
    const viseme = this.targetViseme || neutralViseme();

    // Decaying interaction impulses
    this.interruptImpulse = Math.max(0, this.interruptImpulse - dtSec * 1.4);
    this.bcNodImpulse = Math.max(0, this.bcNodImpulse - dtSec * 1.8);

    // Natural blinks
    let eyeOpen = 1.0;
    if (this.manual.active) {
      eyeOpen = this.manual.eyeOpen;
    } else {
      if (nowMs >= this.nextBlinkAt && this.blinkPhase < 0) {
        this.blinkPhase = 0;
      }
      if (this.blinkPhase >= 0) {
        this.blinkPhase += dtSec * 5.8;
        if (this.blinkPhase >= 1) {
          this.blinkPhase = -1;
          this.nextBlinkAt = nowMs + 2200 + Math.random() * 2600;
        } else {
          eyeOpen = 1.0 - Math.sin(this.blinkPhase * Math.PI);
        }
      }
    }

    const targetMouth = this.manual.active ? this.manual.mouthOpen : viseme.openness;
    const targetForm = this.manual.active
      ? this.manual.mouthForm
      : (this.state === 'BACKCHANNEL_IGNORED' ? 0.45 : this.state === 'INTERRUPTED' ? -0.22 : viseme.form);
    const targetCheek = this.manual.active ? 0 : (viseme.cheekLift || 0);
    const targetEyeSmile = Math.max(
      this.state === 'BACKCHANNEL_IGNORED' ? 0.45 * this.bcNodImpulse : 0,
      targetCheek
    );
    const targetBrowY = this.interruptImpulse * 0.55 + targetCheek * 0.12;

    const kMouthOpen = 1 - Math.exp(-(targetMouth > this.smoothState.mouthOpen ? 18 : 22) * dtSec);
    const kMouthForm = 1 - Math.exp(-13 * dtSec);
    const kExpr = 1 - Math.exp(-10 * dtSec);
    this.smoothState.mouthOpen += (targetMouth - this.smoothState.mouthOpen) * kMouthOpen;
    this.smoothState.mouthForm += (targetForm - this.smoothState.mouthForm) * kMouthForm;
    this.smoothState.cheekLift += (targetCheek - this.smoothState.cheekLift) * kExpr;
    this.smoothState.eyeSmile += (targetEyeSmile - this.smoothState.eyeSmile) * kExpr;
    this.smoothState.browY += (targetBrowY - this.smoothState.browY) * kExpr;

    const mouth = this.manual.active ? targetMouth : this.smoothState.mouthOpen;
    const mouthForm = this.manual.active ? targetForm : this.smoothState.mouthForm;
    const cheekLift = this.smoothState.cheekLift;
    const eyeSmile = this.smoothState.eyeSmile;
    const browY = this.smoothState.browY;

    const listeningTurn = this.state === 'DETOUR_PAUSED' || this.state === 'INTERRUPTED';
    const angleX = this.manual.active
      ? this.manual.angleX
      : Math.sin(t * 0.7) * 2.5 + (listeningTurn ? 5.5 : 0) + (this.state === 'DELIVERING' ? Math.sin(t * 2.3) * 2.0 * clamp(mouth * 2, 0.2, 1) : 0);
    const angleY = this.manual.active
      ? this.manual.angleY
      : Math.sin(t * 1.1) * 1.6 + this.interruptImpulse * 7.5 - this.bcNodImpulse * 6.0 + cheekLift * 2.2 - clamp(viseme.roundness || 0, 0, 1) * 1.8;
    const angleZ = Math.sin(t * 0.55) * 1.8 - this.interruptImpulse * 4.5;

    const gazeX = this.state === 'DETOUR_PAUSED' ? 0.28 : Math.sin(t * 0.4) * 0.14;
    const hairAmp = this.manual.active ? this.manual.hairAmp : 0.65;

    core.setParameterValueById('ParamMouthOpenY', clamp(mouth, 0, 1));
    core.setParameterValueById('ParamMouthForm', clamp(mouthForm, -1, 1));
    core.setParameterValueById('ParamCheek', clamp(cheekLift * 0.45, 0, 0.18));
    core.setParameterValueById('ParamEyeLOpen', clamp(eyeOpen + this.interruptImpulse * 0.15 - cheekLift * 0.08, 0, 1.2));
    core.setParameterValueById('ParamEyeROpen', clamp(eyeOpen + this.interruptImpulse * 0.15 - cheekLift * 0.08, 0, 1.2));
    core.setParameterValueById('ParamEyeLSmile', clamp(eyeSmile, 0, 1));
    core.setParameterValueById('ParamEyeRSmile', clamp(eyeSmile, 0, 1));
    core.setParameterValueById('ParamEyeBallX', gazeX);
    core.setParameterValueById('ParamEyeBallY', this.interruptImpulse * 0.18);
    core.setParameterValueById('ParamBrowLY', browY);
    core.setParameterValueById('ParamBrowRY', browY);
    core.setParameterValueById('ParamAngleX', angleX);
    core.setParameterValueById('ParamAngleY', angleY);
    core.setParameterValueById('ParamAngleZ', angleZ);
    core.setParameterValueById('ParamBodyAngleX', angleX * 0.35);
    core.setParameterValueById('ParamBodyAngleZ', Math.sin(t * 0.55 - 0.6) * 1.4);
    core.setParameterValueById('ParamBreath', (Math.sin(t * 1.7) + 1) / 2);
    core.setParameterValueById('ParamHairFront', hairAmp * (0.45 * Math.sin(t * 1.4)));
    core.setParameterValueById('ParamHairSide', hairAmp * (0.65 * Math.sin(t * 1.5 - 0.4) + 0.18 * Math.sin(t * 2.8)));
    core.setParameterValueById('ParamHairBack', hairAmp * (0.55 * Math.sin(t * 1.3 - 0.9)));
  }

  getInfo() {
    if (!this.ready) return 'Live2D 尚未加载';
    const ids = this.model.internalModel.coreModel._model?.parameters?.ids || [];
    return `Live2D 就绪 · 参数总数=${ids.length} · 主口型=ParamMouthOpenY / ParamMouthForm`;
  }
}

/* ============================================================================
 * Spine 3.8 Closure Rig Controller
 * ========================================================================== */
class SpineClosureController {
  constructor(canvas) {
    this.canvas = canvas;
    this.ready = false;
    this.active = false;
    this.gl = null;
    this.renderer = null;
    this.skeleton = null;
    this.animState = null;
    this.bounds = null;
    this.pma = true;
    this.slotSwap = true;
    this.gain = 1.0;
    this.mouthDy = 0.0;
    this.mouthScale = 0.16;
    this.zoom = 1.05;
    this.offsetY = 0;
    this.state = 'IDLE';
    this.interruptImpulse = 0;
    this.mouthBone = null;
    this.mouthChildren = [];
    this.headBone = null;
    this.eyebrowBone = null;
    this.lEyeBone = null;
    this.rEyeBone = null;
    this.mouthSlot = null;
    this.mouthShadowSlot = null;
    this.mouthShadowAttachment = null;
    this.mouthAttachments = [];
    this.teethSlots = [];
  }

  async init() {
    if (this.ready) return;
    if (!window.spine?.webgl) throw new Error('Spine 3.8 WebGL 运行库未加载');
    const context = new spine.webgl.ManagedWebGLRenderingContext(this.canvas, {alpha: true, premultipliedAlpha: true});
    this.gl = context.gl;
    this.renderer = new spine.webgl.SceneRenderer(this.canvas, context, true);
    const assetManager = new spine.webgl.AssetManager(context, '/assets/spine/');
    assetManager.loadBinary('live_007_closre.skel');
    assetManager.loadTextureAtlas('live_007_closre.atlas');

    await new Promise((resolve, reject) => {
      const check = () => {
        if (assetManager.hasErrors()) {
          reject(new Error(JSON.stringify(assetManager.getErrors())));
          return;
        }
        if (assetManager.isLoadingComplete()) resolve();
        else requestAnimationFrame(check);
      };
      check();
    });

    const atlas = assetManager.get('live_007_closre.atlas');
    const atlasLoader = new spine.AtlasAttachmentLoader(atlas);
    const binary = new spine.SkeletonBinary(atlasLoader);
    const skelData = binary.readSkeletonData(assetManager.get('live_007_closre.skel'));
    this.skeleton = new spine.Skeleton(skelData);
    this.skeleton.setToSetupPose();
    this.skeleton.updateWorldTransform();

    const offset = new spine.Vector2();
    const size = new spine.Vector2();
    this.skeleton.getBounds(offset, size, []);
    this.bounds = {offset, size};

    const stateData = new spine.AnimationStateData(skelData);
    stateData.defaultMix = 0.25;
    this.animState = new spine.AnimationState(stateData);
    const hasIdle = skelData.animations.some(a => a.name === 'Idle');
    if (hasIdle) this.animState.setAnimation(0, 'Idle', true);
    else if (skelData.animations[0]) this.animState.setAnimation(0, skelData.animations[0].name, true);

    // Inspect bones & mouth slot cleanly
    this.mouthBone = this.skeleton.findBone('Mouth');
    this.headBone = this.skeleton.findBone('Head');
    this.eyebrowBone = this.skeleton.findBone('Eyebrow');
    this.lEyeBone = this.skeleton.findBone('L_Eye');
    this.rEyeBone = this.skeleton.findBone('R_Eye');
    this.mouthChildren = this.skeleton.bones.filter(b => b.parent && b.parent.data.name === 'Mouth');
    this.teethSlots = [
      'Head_Mouth_A',
      'Head_Mouth_B',
      'Head_Mouth_Teeth',
      'Head_Mouth_Up',
      'Head_Mouth_Down',
      'Head_Mouth_Line_Down',
      'Head_Mouth_Line_Up',
    ].filter(n => Boolean(this.skeleton.findSlot(n)));

    const shadowSlot = this.skeleton.findSlot('Head_Mouth_Shadow');
    if (shadowSlot) {
      this.mouthShadowSlot = shadowSlot;
      this.mouthShadowAttachment = shadowSlot.attachment?.name || shadowSlot.data?.attachmentName || null;
    }

    const slot = this.skeleton.findSlot('Head_Mouth_2');
    if (slot) {
      this.mouthSlot = slot;
      const idx = slot.data.index;
      const defaultSkin = skelData.defaultSkin || skelData.skins[0];
      const names = new Set();
      if (defaultSkin) {
        const slotEntries = [];
        defaultSkin.getAttachmentsForSlot(idx, slotEntries);
        for (const entry of slotEntries) {
          names.add(entry.name);
        }
      }
      if (slot.data.attachmentName) names.add(slot.data.attachmentName);
      this.mouthAttachments = [...names];
    }
    this.ready = true;
  }

  playAnimation(name) {
    if (!this.ready || !this.animState) return;
    const anim = this.skeleton.data.findAnimation(name);
    if (!anim) return;
    if (name === 'Idle') {
      this.animState.setAnimation(0, 'Idle', true);
    } else {
      this.animState.setAnimation(0, name, false);
      this.animState.addAnimation(0, 'Idle', true, 0);
    }
  }

  setState(nextState) {
    if (nextState !== this.state && nextState === 'INTERRUPTED') {
      this.interruptImpulse = 1.0;
    }
    this.state = nextState;
  }

  updateAndDraw(dtSec, visemeInput) {
    if (!this.ready || !this.active || !this.skeleton) return;
    const gl = this.gl;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const ch = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    gl.viewport(0, 0, cw, ch);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    this.interruptImpulse = Math.max(0, this.interruptImpulse - dtSec * 1.4);

    // Step Spine animation first
    this.animState.update(dtSec);
    this.animState.apply(this.skeleton);

    const viseme = typeof visemeInput === 'number'
      ? {...neutralViseme(), openness: visemeInput}
      : (visemeInput || neutralViseme());
    const open = clamp(viseme.openness * this.gain, 0, 1);
    const round = clamp(viseme.roundness, 0, 1);
    const spread = clamp(viseme.spread, 0, 1);
    const cheek = clamp(viseme.cheekLift || 0, 0, 1);
    const isOpen = viseme.openness > 0.16;

    // Hide Head_Mouth_Shadow whenever mouth is open so zero stray skin shadow pixels can protrude onto chin/collar.
    if (this.mouthShadowSlot) {
      if (isOpen) {
        this.skeleton.setAttachment('Head_Mouth_Shadow', null);
      } else if (this.mouthShadowAttachment && !this.mouthShadowSlot.attachment) {
        this.skeleton.setAttachment('Head_Mouth_Shadow', this.mouthShadowAttachment);
      }
    }

    // On live_007_closre, Mouth local +X points UP (vertical height) and local +Y points LEFT (width).
    if (this.mouthSlot && this.slotSwap && this.mouthAttachments.includes('Head_Mouth_2') && this.mouthAttachments.includes('Head_Mouth_1')) {
      this.skeleton.setAttachment('Head_Mouth_2', isOpen ? 'Head_Mouth_2' : 'Head_Mouth_1');
      if (isOpen) {
        for (const sName of this.teethSlots) {
          this.skeleton.setAttachment(sName, null);
        }
      }
    } else if (this.mouthSlot && this.mouthAttachments.includes('Head_Mouth_1')) {
      this.skeleton.setAttachment('Head_Mouth_2', 'Head_Mouth_1');
    } else if (this.mouthSlot && this.mouthSlot.data.attachmentName) {
      this.skeleton.setAttachment('Head_Mouth_2', this.mouthSlot.data.attachmentName);
    }

    if (this.mouthBone && isOpen) {
      const vScale = clamp(0.42 + open * (0.62 + this.mouthScale) - spread * 0.32, 0.36, 1.18);
      const hScale = clamp(0.95 - round * 0.44 + spread * 0.24, 0.48, 1.24);
      this.mouthBone.scaleX *= vScale;
      this.mouthBone.scaleY *= hScale;
    }
    if (cheek > 0.02) {
      if (this.lEyeBone) {
        this.lEyeBone.x += cheek * 1.4;
        this.lEyeBone.scaleX *= 1 - cheek * 0.14;
      }
      if (this.rEyeBone) {
        this.rEyeBone.x += cheek * 1.4;
        this.rEyeBone.scaleX *= 1 - cheek * 0.14;
      }
    }

    if (this.eyebrowBone && this.interruptImpulse > 0) {
      this.eyebrowBone.x += this.interruptImpulse * 5.0;
    }
    if (this.headBone && (this.interruptImpulse > 0 || open > 0.05)) {
      const t = performance.now() / 1000;
      this.headBone.rotation += this.interruptImpulse * 3.5 + (this.state === 'DELIVERING' ? Math.sin(t * 2.5) * open * 2.0 : 0);
    }

    this.skeleton.updateWorldTransform();

    // Camera framing from setup bounds
    const pad = 1.12;
    const bw = Math.max(100, this.bounds.size.x * pad);
    const bh = Math.max(100, this.bounds.size.y * pad);
    const aspect = cw / ch;
    let vw, vh;
    if (bw / bh > aspect) {
      vw = bw / this.zoom;
      vh = vw / aspect;
    } else {
      vh = bh / this.zoom;
      vw = vh * aspect;
    }
    this.renderer.camera.position.x = this.bounds.offset.x + this.bounds.size.x / 2;
    this.renderer.camera.position.y = this.bounds.offset.y + this.bounds.size.y / 2 + this.offsetY;
    this.renderer.camera.viewportWidth = vw;
    this.renderer.camera.viewportHeight = vh;

    this.renderer.begin();
    this.renderer.drawSkeleton(this.skeleton, this.pma);
    this.renderer.end();
  }

  getInfo() {
    if (!this.ready) return 'Spine 3.8 尚未加载';
    const anims = this.skeleton.data.animations.map(a => a.name).join(', ');
    const children = this.mouthChildren.map(b => b.data.name).join(', ') || 'none';
    const atts = this.mouthAttachments.join(', ') || 'none';
    return `Spine 3.8.99 就绪 · 动作=[${anims}] · Mouth子骨骼=[${children}] · 嘴槽贴图=[${atts}]`;
  }
}

/* ============================================================================
 * Main Demo Studio Controller
 * ========================================================================== */
const audio = new DemoAudioEngine();
const live2d = new Live2DClosureController($('live2d-canvas'));
const spineRig = new SpineClosureController($('spine-canvas'));

let activeEngine = 'live2d';
let activeArm = 'c_full';
let demoManifest = null;
let auditionManifest = null;
let demoConfig = null;
let cnScriptData = null;
const ttsAudioCache = new Map();
let activeTtsAbort = null;
let synthMouthOn = false;
let forcedVisemeKey = 'auto';
let currentViseme = neutralViseme();
let audioMode = 'theater'; // 'theater' | 'audition'
let lastFrameMs = performance.now();
let seeking = false;
let manualInterruptUntil = 0;

const browserTts = {
  active: false,
  hasStarted: false,
  startedAt: 0,
  token: 0,
  label: '',
  fallbackTimer: null,
};

function currentArmData() {
  return demoManifest?.arms?.[activeArm] || null;
}

async function switchEngine(engine) {
  activeEngine = engine;
  $('btn-engine-live2d').classList.toggle('active', engine === 'live2d');
  $('btn-engine-spine').classList.toggle('active', engine === 'spine');
  $('live2d-canvas').hidden = engine !== 'live2d';
  $('spine-canvas').hidden = engine !== 'spine';
  $('live2d-sliders').hidden = engine !== 'live2d';
  $('spine-sliders').hidden = engine !== 'spine';
  $('btn-spine-intro').hidden = engine !== 'spine';
  $('btn-spine-closeup').hidden = engine !== 'spine';
  $('stage-engine-badge').textContent = engine === 'spine' ? 'Spine 3.8 · 商店立绘' : 'Live2D Cubism 4';

  live2d.active = engine === 'live2d';
  spineRig.active = engine === 'spine';
  $('avatar-loading').hidden = false;
  $('avatar-loading').textContent = engine === 'spine' ? '加载 Spine 3.8 可露希尔…' : '加载 Live2D 可露希尔…';

  try {
    if (engine === 'live2d') {
      await live2d.init();
      live2d.app?.ticker?.start();
    } else {
      live2d.app?.ticker?.stop();
      await spineRig.init();
    }
    $('avatar-loading').hidden = true;
    $('rig-diagnostics').textContent = engine === 'live2d' ? live2d.getInfo() : spineRig.getInfo();
  } catch (err) {
    $('avatar-loading').textContent = `加载失败：${err.message}`;
    $('rig-diagnostics').textContent = err.message;
  }
}

function updateStateBadge(state) {
  const map = {
    IDLE: 'IDLE · 待机',
    DELIVERING: 'DELIVERING · 讲述中',
    BACKCHANNEL_IGNORED: 'BACKCHANNEL · 附和忽略',
    INTERRUPTED: 'INTERRUPTED · 句中打断',
    DETOUR_PAUSED: 'DETOUR_PAUSED · 岔题问答',
    RESUMING: 'RESUMING · 断点续讲',
    COMPLETED: 'COMPLETED · 讲完兑现',
  };
  const badge = $('stage-state-badge');
  badge.dataset.state = state || 'IDLE';
  badge.textContent = map[state] || state || 'IDLE';
  live2d.setState(state);
  spineRig.setState(state);
}

function renderArmUI() {
  const data = currentArmData();
  if (!data) return;
  $('story-title').textContent = `《${data.story_title}》`;
  $('bundle-subtitle').textContent = demoManifest.label || '';
  const isNaive = activeArm === 'barge_naive';
  const verdict = $('arm-verdict-badge');
  verdict.textContent = isNaive ? 'Naive Barge · 幻觉上下文对照' : 'Spoken-State Memory · Full (C)';
  verdict.classList.toggle('bad', isNaive);

  const m = data.metrics || {};
  $('kpi-stop').textContent = m.stop_latency_ms != null ? `${m.stop_latency_ms} ms` : '—';
  $('kpi-ttfa').textContent = m.turn2_ttfa_ms != null ? `${m.turn2_ttfa_ms} ms` : '—';
  $('kpi-cancel').textContent = m.t1_canceled_tts_s != null ? `${m.t1_canceled_tts_s} s` : '—';
  $('kpi-util').textContent = m.t1_util_pct != null ? `${m.t1_util_pct}%` : '—';

  const strip = $('section-strip');
  strip.replaceChildren();
  for (const s of data.sections || []) {
    const div = document.createElement('div');
    div.className = 'sec-chip locked';
    div.dataset.sec = String(s.section_id);
    div.textContent = `Sec ${s.section_id}`;
    strip.append(div);
  }

  const list = $('timeline-list');
  list.replaceChildren();
  (data.timeline || []).forEach((item, idx) => {
    const card = document.createElement('div');
    card.className = `turn-card ${item.speaker} state-${item.state}`;
    card.dataset.idx = String(idx);
    card.innerHTML = `<div class="turn-meta"><span>${item.turn_label}</span><span>${fmtTime(item.at_ms / 1000)}</span></div><div class="turn-text"></div>`;
    card.querySelector('.turn-text').textContent = item.text || '';
    card.onclick = async () => {
      stopBrowserTts('cancelled');
      if (audioMode !== 'theater' || !audio.buffer) {
        audioMode = 'theater';
        const wavUrl = `${data.wav_url}${data.wav_url.includes('?') ? '&' : '?'}t=${Date.now()}`;
        await audio.loadUrl(wavUrl, true);
      }
      audio.play(item.at_ms / 1000);
      $('btn-play-pause').textContent = '⏸ 暂停演示';
    };
    list.append(card);
  });
  syncHudAtMs(0);
}

function syncHudAtMs(curMs) {
  const data = currentArmData();
  if (!data) return;
  const tl = data.timeline || [];
  let activeIdx = -1;
  for (let i = 0; i < tl.length; i++) {
    if (curMs >= tl[i].at_ms) activeIdx = i;
  }
  const activeItem = activeIdx >= 0 ? tl[activeIdx] : null;
  if (performance.now() > manualInterruptUntil) {
    updateStateBadge(activeItem?.state || 'IDLE');
  }
  $('active-turn-label').textContent = activeItem ? activeItem.turn_label : '准备就绪';

  const ratio = activeItem?.heard_ratio ?? 0;
  $('hud-progress-pct').textContent = `${Math.round(ratio * 100)}% 已听`;
  const activeSec = activeItem?.active_section ?? 1;
  const totalSec = (data.sections || []).length;
  document.querySelectorAll('#section-strip .sec-chip').forEach(el => {
    const sid = Number(el.dataset.sec);
    el.classList.remove('heard', 'active', 'locked');
    if (ratio >= 0.99 || sid < activeSec) el.classList.add('heard');
    else if (sid === activeSec) el.classList.add('active');
    else el.classList.add(activeArm === 'barge_naive' ? 'heard' : 'locked');
  });
  if (totalSec > 0 && ratio === 0) {
    document.querySelectorAll('#section-strip .sec-chip').forEach(el => {
      el.classList.remove('heard', 'active');
      el.classList.add('locked');
    });
  }

  const cons = activeItem?.constraints || [];
  if (cons.length) {
    $('constraint-status').textContent = cons[0].status;
    $('constraint-status').className = `c-status ${cons[0].status}`;
    $('constraint-text').textContent = cons[0].detail;
  } else {
    $('constraint-status').textContent = 'PENDING';
    $('constraint-status').className = 'c-status';
    $('constraint-text').textContent = data.metrics?.constraint_instruction || 'Turn 3 后激活跨轮约束';
  }

  document.querySelectorAll('#timeline-list .turn-card').forEach((el, i) => {
    const isCur = i === activeIdx;
    el.classList.toggle('current', isCur);
    if (isCur && audio.playing && audioMode === 'theater') {
      el.scrollIntoView({block: 'nearest', behavior: 'smooth'});
    }
  });
}

async function switchArm(arm) {
  stopAllAuditionPlayback();
  activeArm = arm;
  $('btn-arm-c').classList.toggle('active', arm === 'c_full');
  $('btn-arm-b0').classList.toggle('active', arm === 'barge_naive');
  renderArmUI();
  const data = currentArmData();
  if (!data) return;
  $('btn-play-pause').textContent = '加载音频…';
  try {
    audioMode = 'theater';
    const wavUrl = `${data.wav_url}${data.wav_url.includes('?') ? '&' : '?'}t=${Date.now()}`;
    const dur = await audio.loadUrl(wavUrl, true);
    $('time-display').textContent = `00:00 / ${fmtTime(dur)}`;
    $('seek-slider').value = '0';
    $('btn-play-pause').textContent = '▶ 播放对比演示';
  } catch (err) {
    $('btn-play-pause').textContent = '音频加载失败';
    $('bundle-subtitle').textContent = err.message;
  }
}

function renderAuditionList() {
  const list = $('audition-list');
  list.replaceChildren();
  const items = auditionManifest?.items || [];
  if (!items.length) {
    $('audition-hint').textContent = '暂无试听音频，请先运行 bash scripts/setup_closure_demo.sh';
    return;
  }
  $('audition-hint').textContent = auditionManifest.pending_enrollment
    ? '当前已加载原始 EN / CN 参考音频可直接试听与对嘴型；在终端运行 bash scripts/setup_closure_demo.sh 即可自动生成 EN 克隆 vs CN 跨语种克隆与青年男声对比音频。'
    : '已生成 EN 克隆 vs CN 跨语种克隆与男声试听片段：点击试听即可用同一人物实时对比口型与自然度。';

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'audition-item';
    row.innerHTML = `<div class="a-info"><div class="a-title"></div><div class="a-sub"></div></div><button class="mini-btn"></button>`;
    row.querySelector('.a-title').textContent = item.label;
    row.querySelector('.a-sub').textContent = item.status === 'ok'
      ? `${item.duration_s}s · ${item.instruction ? `[${item.instruction}] ` : ''}${item.text.slice(0, 62)}${item.text.length > 62 ? '…' : ''}`
      : `不可用：${item.error || '跳过'}`;
    const btn = row.querySelector('button');
    if (item.status !== 'ok') {
      btn.textContent = '不可用';
      btn.disabled = true;
    } else {
      btn.textContent = '▶ 试听对嘴型';
      btn.onclick = async () => {
        stopAllAuditionPlayback();
        audioMode = 'audition';
        $('btn-play-pause').textContent = '▶ 播放对比演示';
        $('audition-now').textContent = `正在加载：${item.label}`;
        await audio.loadUrl(item.url, false);
        audio.play(0);
        $('btn-play-audition').textContent = '⏸ 暂停试听';
        $('audition-now').textContent = `正在试听：${item.label} (${item.duration_s}s)`;
      };
    }
    list.append(row);
  }
}

const AUTO_SECTION_EMOTIONS = Object.freeze({
  1: {scenario: 'role:一个旁白', emotion: 'sad', tag: '旁白 · sad'},
  2: {scenario: 'role:一个旁白', emotion: 'neutral', tag: '旁白 · neutral'},
  3: {scenario: 'scenario:闲聊互动', emotion: 'happy', tag: '闲聊 · happy'},
  4: {scenario: 'role:一个旁白', emotion: 'sad', tag: '旁白 · sad'},
  5: {scenario: 'scenario:闲聊互动', emotion: 'happy', tag: '闲聊 · happy'},
});

function weightedInstructionLength(text) {
  let len = 0;
  for (const ch of String(text || '')) {
    len += /[\u2E80-\u9FFF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/.test(ch) ? 2 : 1;
  }
  return len;
}

function buildInstruction(scenarioVal, emotionVal, sectionId = null, isUserTurn = false) {
  if (scenarioVal === 'none') return '';
  if (scenarioVal === 'custom') {
    return String($('script-instruction-input')?.value || '').trim();
  }
  let useScenario = scenarioVal;
  let useEmotion = emotionVal || 'neutral';
  if (scenarioVal === 'auto') {
    if (isUserTurn) {
      useScenario = 'scenario:闲聊互动';
      useEmotion = 'neutral';
    } else {
      const preset = AUTO_SECTION_EMOTIONS[Number(sectionId)] || {scenario: 'role:一个旁白', emotion: 'neutral'};
      useScenario = preset.scenario;
      useEmotion = preset.emotion;
    }
  }
  if (useScenario === 'emotion_only') return `你说话的情感是${useEmotion}。`;
  if (useScenario.startsWith('role:')) {
    return `你现在说话的角色是${useScenario.slice(5)}，你说话的情感是${useEmotion}。`;
  }
  if (useScenario.startsWith('scenario:')) {
    return `你正在进行${useScenario.slice(9)}，你说话的情感是${useEmotion}。`;
  }
  if (useScenario.startsWith('identity:')) {
    return `你正在以一个${useScenario.slice(9)}的身份说话，你说话的情感是${useEmotion}。`;
  }
  return '';
}

function syncInstructionUi() {
  const scenEl = $('script-scenario-select');
  const emoEl = $('script-emotion-select');
  const inp = $('script-instruction-input');
  const cnt = $('script-instruction-count');
  if (!scenEl || !emoEl || !inp || !cnt) return;
  const scen = scenEl.value;
  emoEl.disabled = scen === 'none' || scen === 'custom' || scen === 'auto';
  if (scen !== 'custom') {
    inp.value = scen === 'auto'
      ? buildInstruction('auto', emoEl.value, 1, false)
      : buildInstruction(scen, emoEl.value, null, false);
  }
  const wLen = weightedInstructionLength(inp.value.trim());
  cnt.textContent = `${wLen}/100`;
  cnt.classList.toggle('over', wLen > 100);
}

function resolveInstructionForItem(sectionId = null, isUserTurn = false) {
  const scen = $('script-scenario-select')?.value || 'auto';
  const emo = $('script-emotion-select')?.value || 'neutral';
  if (scen === 'custom') return String($('script-instruction-input')?.value || '').trim();
  return buildInstruction(scen, emo, sectionId, isUserTurn);
}

function resolveScriptVoice(choiceKey) {
  if (choiceKey === 'browser_tts') return 'browser_tts';
  const v = demoConfig?.voices || {};
  if (choiceKey === 'closure_en') return v.closure_en || v.closure_cn || v.default_tts || '';
  if (choiceKey === 'user_male') return v.user_male || 'longanyang';
  return v.closure_cn || v.closure_en || v.default_tts || '';
}

function setScriptStatus(status, message, fallbackOpt = null) {
  const banner = $('script-status-banner');
  if (!banner) return;
  banner.hidden = false;
  banner.dataset.status = status || 'idle';
  banner.replaceChildren();
  const txt = document.createElement('span');
  txt.className = 'sb-text';
  txt.textContent = message;
  banner.append(txt);
  if (status === 'error' && fallbackOpt?.text) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mini-btn banner-fallback-btn';
    btn.textContent = '改用浏览器即时朗读试听';
    btn.onclick = () => speakOfflineBrowser(fallbackOpt);
    banner.append(btn);
  }
}

function stopBrowserTts(reason = 'stopped') {
  browserTts.token++;
  const wasActive = browserTts.active;
  browserTts.active = false;
  browserTts.hasStarted = false;
  if (browserTts.fallbackTimer) {
    clearTimeout(browserTts.fallbackTimer);
    browserTts.fallbackTimer = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try { window.speechSynthesis.cancel(); } catch {}
  }
  if (wasActive && reason === 'done') {
    updateStateBadge('IDLE');
    $('btn-play-audition').textContent = '▶ 播放试听';
    $('audition-now').textContent = `浏览器离线朗读完毕：${browserTts.label}`;
    setScriptStatus('ok', `✓ 浏览器离线朗读完成：${browserTts.label}`);
  }
}

function stopAllAuditionPlayback() {
  if (activeTtsAbort) {
    activeTtsAbort.abort(new DOMException('已切换试听', 'AbortError'));
    activeTtsAbort = null;
  }
  stopBrowserTts('cancelled');
  audio.stop(false);
  $('btn-play-pause').textContent = '▶ 播放对比演示';
}

function speakOfflineBrowser({text, label}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return;
  stopAllAuditionPlayback();
  audioMode = 'audition';

  if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    const msg = '当前浏览器不支持 Web Speech API (speechSynthesis) 离线朗读。';
    $('audition-now').textContent = msg;
    setScriptStatus('error', `✗ ${msg}`);
    return;
  }

  const token = ++browserTts.token;
  browserTts.active = true;
  browserTts.hasStarted = false;
  browserTts.startedAt = performance.now();
  browserTts.label = label || '剧本片段';

  const utter = new SpeechSynthesisUtterance(cleanText);
  utter.lang = 'zh-CN';
  utter.rate = 1.0;
  const voices = window.speechSynthesis.getVoices?.() || [];
  const zhVoice = voices.find(v => /^zh[-_]?CN/i.test(v.lang)) || voices.find(v => /^zh/i.test(v.lang));
  if (zhVoice) utter.voice = zhVoice;

  utter.onstart = () => {
    if (token !== browserTts.token) return;
    browserTts.hasStarted = true;
    updateStateBadge('DELIVERING');
  };
  utter.onend = () => {
    if (token !== browserTts.token) return;
    stopBrowserTts('done');
  };
  utter.onerror = e => {
    if (token !== browserTts.token) return;
    if (e?.error === 'canceled' || e?.error === 'interrupted') return;
    browserTts.active = false;
    browserTts.hasStarted = false;
    if (browserTts.fallbackTimer) {
      clearTimeout(browserTts.fallbackTimer);
      browserTts.fallbackTimer = null;
    }
    updateStateBadge('IDLE');
    const errMsg = `浏览器离线朗读出错：${e?.error || 'unknown'}`;
    $('audition-now').textContent = errMsg;
    $('btn-play-audition').textContent = '▶ 播放试听';
    setScriptStatus('error', `✗ ${errMsg}`);
  };

  setScriptStatus('ok', `🔊 浏览器离线朗读中：${browserTts.label}`);
  $('audition-now').textContent = `浏览器离线朗读中：${browserTts.label}`;
  $('btn-play-audition').textContent = '⏸ 停止试听';
  updateStateBadge('DELIVERING');

  try {
    window.speechSynthesis.speak(utter);
  } catch (err) {
    browserTts.active = false;
    updateStateBadge('IDLE');
    setScriptStatus('error', `✗ 启动浏览器朗读失败：${err.message}`);
    return;
  }

  // Safety bound so mouth never stays stuck if headless Chromium omits speechSynthesis onend
  const maxMs = Math.max(8000, Math.min(45000, cleanText.length * 420));
  browserTts.fallbackTimer = setTimeout(() => {
    if (token === browserTts.token && browserTts.active && !window.speechSynthesis.speaking) {
      stopBrowserTts('done');
    }
  }, maxMs);
}

async function auditionTextViaTts({text, voice, instruction = '', label, triggerBtn = null}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return;
  if (voice === 'browser_tts') {
    speakOfflineBrowser({text: cleanText, label});
    return;
  }
  const cleanInstr = String(instruction || '').trim();
  if (cleanInstr && weightedInstructionLength(cleanInstr) > 100) {
    const msg = `Instruct 长度超出限制 (${weightedInstructionLength(cleanInstr)}/100，汉字计 2 字符)`;
    $('audition-now').textContent = msg;
    setScriptStatus('error', `✗ ${msg}`);
    return;
  }
  stopAllAuditionPlayback();
  const voiceKey = voice || resolveScriptVoice('closure_cn');
  const cacheKey = `${voiceKey}::${cleanInstr}::${cleanText}`;
  const origLabel = triggerBtn ? triggerBtn.textContent : '';
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = '合成中…';
  }
  const controller = new AbortController();
  activeTtsAbort = controller;
  const timeoutId = setTimeout(() => {
    controller.abort(new DOMException('TTS 请求超时 (45s)', 'TimeoutError'));
  }, 45000);
  try {
    let url = ttsAudioCache.get(cacheKey);
    let cachedNote = '';
    if (!url) {
      $('audition-now').textContent = `正在合成试听：${label}…`;
      const instrNote = cleanInstr ? ` · 指令：${cleanInstr}` : ' · 无指令原声';
      setScriptStatus('loading', `正在调用 /api/tts 合成「${label}」（音色：${voiceKey || '默认'}${instrNote}）…`);
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          text: cleanText,
          language: 'zh',
          rate: 1.0,
          voice: voiceKey,
          ...(cleanInstr ? {instruction: cleanInstr, language_hints: ['zh']} : {}),
        }),
        signal: controller.signal,
      });
      const rawBody = await resp.text();
      let data = null;
      try { data = JSON.parse(rawBody); } catch {}
      if (!resp.ok) {
        const errDetail = data?.error || rawBody.slice(0, 180) || `HTTP ${resp.status}`;
        throw new Error(errDetail);
      }
      if (!data?.audio_base64) {
        throw new Error('服务端返回缺少 audio_base64 字段');
      }
      const binStr = atob(data.audio_base64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      const blob = new Blob([bytes], {type: data.mime || 'audio/wav'});
      url = URL.createObjectURL(blob);
      ttsAudioCache.set(cacheKey, url);
    } else {
      cachedNote = ' (缓存)';
    }
    if (controller.signal.aborted) return;
    audioMode = 'audition';
    $('btn-play-pause').textContent = '▶ 播放对比演示';
    const dur = await audio.loadUrl(url, false);
    audio.play(0);
    $('btn-play-audition').textContent = '⏸ 暂停试听';
    const doneInstr = cleanInstr ? ` · 指令：${cleanInstr}` : ' · 无指令原声';
    $('audition-now').textContent = `正在试听：${label} (${dur.toFixed(1)}s)${doneInstr}`;
    setScriptStatus('ok', `✓ 合成完成 ${dur.toFixed(1)}s${cachedNote}${doneInstr} · 正在播放：${label}`);
  } catch (err) {
    const isCancelledBySwitch = err?.name === 'AbortError' && controller.signal.reason?.message === '已切换试听';
    if (!isCancelledBySwitch) {
      const reason = (err?.name === 'TimeoutError' || controller.signal.reason?.name === 'TimeoutError')
        ? '请求超时 (45s)，/api/tts 未能及时响应'
        : (err?.message || '未知错误');
      $('audition-now').textContent = `试听合成失败：${reason}`;
      setScriptStatus('error', `✗ /api/tts 合成失败：${reason}`, {text: cleanText, label});
    }
  } finally {
    clearTimeout(timeoutId);
    if (activeTtsAbort === controller) activeTtsAbort = null;
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origLabel;
    }
  }
}

function setVisemeButtonActive(key) {
  forcedVisemeKey = key;
  document.querySelectorAll('.viseme-btn').forEach(b => b.classList.toggle('active', b.dataset.viseme === key));
}

function renderVoiceReadiness(cfg) {
  const wrap = $('voice-readiness');
  if (!wrap) return;
  const v = cfg?.voices || {};
  const badges = [
    {label: `CN 克隆: ${v.closure_cn ? '已就绪' : '未注册'}`, ok: Boolean(v.closure_cn)},
    {label: `EN 克隆: ${v.closure_en ? '已就绪' : '未注册'}`, ok: Boolean(v.closure_en)},
    {label: `男声听众: ${v.user_male || 'longanyang'}`, ok: true},
  ];
  wrap.replaceChildren();
  for (const b of badges) {
    const span = document.createElement('span');
    span.className = `vr-badge${b.ok ? ' ok' : ''}`;
    span.textContent = b.label;
    wrap.append(span);
  }
}

function renderScriptPreview(data) {
  const box = $('cn-script-preview');
  if (!box) return;
  const c = (data?.cases || [])[0];
  if (!c?.runtime) {
    box.textContent = '未能读取 demo_cases_cn.json';
    return;
  }
  const rt = c.runtime;
  box.replaceChildren();
  const appendItem = (cls, title, body, isUserTurn = false, sectionId = null) => {
    const div = document.createElement('div');
    div.className = cls;
    const span = document.createElement('div');
    span.className = 'cn-sec-txt';
    const b = document.createElement('strong');
    b.textContent = `${title}`;
    span.append(b);
    if (!isUserTurn && sectionId && AUTO_SECTION_EMOTIONS[sectionId]) {
      const tag = document.createElement('span');
      tag.className = 'sec-emo-tag';
      tag.textContent = AUTO_SECTION_EMOTIONS[sectionId].tag;
      span.append(tag);
    }
    span.append(document.createTextNode(`: ${body}`));
    const btnGroup = document.createElement('div');
    btnGroup.className = 'cn-sec-btns';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mini-btn cn-sec-btn';
    btn.textContent = '▶ 试听';
    btn.onclick = () => {
      const selected = $('script-voice-select')?.value || 'closure_cn';
      const voice = selected === 'browser_tts'
        ? 'browser_tts'
        : resolveScriptVoice(isUserTurn ? 'user_male' : selected);
      const instruction = resolveInstructionForItem(sectionId, isUserTurn);
      auditionTextViaTts({
        text: body,
        voice,
        instruction,
        label: `《${rt.story_title || '投资人'}》${title}`,
        triggerBtn: btn,
      });
    };
    btnGroup.append(btn);

    if (!isUserTurn) {
      const plainBtn = document.createElement('button');
      plainBtn.type = 'button';
      plainBtn.className = 'mini-btn cn-sec-btn subtle';
      plainBtn.textContent = '原声对照';
      plainBtn.onclick = () => {
        const selected = $('script-voice-select')?.value || 'closure_cn';
        const voice = selected === 'browser_tts' ? 'browser_tts' : resolveScriptVoice(selected);
        auditionTextViaTts({
          text: body,
          voice,
          instruction: '',
          label: `《${rt.story_title || '投资人'}》${title} (无指令原声)`,
          triggerBtn: plainBtn,
        });
      };
      btnGroup.append(plainBtn);
    }

    div.append(span, btnGroup);
    box.append(div);
  };
  for (const sec of rt.sections || []) {
    appendItem('cn-sec', `Sec ${sec.section_id}`, sec.text, false, sec.section_id);
  }
  const turns = rt.turns || {};
  if (turns.start_story?.text) appendItem('cn-sec turn', 'Turn 1 起讲', turns.start_story.text, true);
  if (turns.backchannel_probe?.text) appendItem('cn-sec turn', 'Event 1.5 附和', turns.backchannel_probe.text, true);
  if (turns.barge_in_qa?.text) appendItem('cn-sec turn', 'Turn 2 打断问答', turns.barge_in_qa.text, true);
  if (turns.detour_and_constraint?.text) appendItem('cn-sec turn', 'Turn 3 岔题+结尾约定', turns.detour_and_constraint.text, true);
  if (turns.resume_story?.text) appendItem('cn-sec turn', 'Turn 4 断点续讲', turns.resume_story.text, true);
}

function bindRigControls() {
  $('btn-synth-mouth').onclick = () => {
    synthMouthOn = !synthMouthOn;
    if (synthMouthOn) {
      live2d.manual.active = false;
      setVisemeButtonActive('auto');
      updateStateBadge('DELIVERING');
    } else {
      updateStateBadge('IDLE');
    }
    $('btn-synth-mouth').textContent = `音素轮播测试：${synthMouthOn ? '开' : '关'}`;
  };

  document.querySelectorAll('.viseme-btn').forEach(btn => {
    btn.onclick = () => {
      const key = btn.dataset.viseme;
      setVisemeButtonActive(key);
      synthMouthOn = false;
      $('btn-synth-mouth').textContent = '音素轮播测试：关';
      if (key === 'auto') {
        live2d.manual.active = false;
        updateStateBadge('IDLE');
        return;
      }
      live2d.manual.active = false;
      updateStateBadge(key === 'closed' ? 'IDLE' : 'DELIVERING');
    };
  });

  $('btn-rig-reset').onclick = () => {
    live2d.manual.active = false;
    synthMouthOn = false;
    setVisemeButtonActive('auto');
    $('btn-synth-mouth').textContent = '音素轮播测试：关';
    document.querySelectorAll('#live2d-sliders input').forEach(inp => {
      const def = {mouthOpen: 0, mouthForm: 0.05, eyeOpen: 1, angleX: 0, angleY: 0, hairAmp: 0.7}[inp.dataset.l2d];
      inp.value = String(def);
      inp.nextElementSibling.textContent = Number(def).toFixed(inp.dataset.l2d.startsWith('angle') ? 0 : 2);
      live2d.manual[inp.dataset.l2d] = def;
    });
    spineRig.gain = 1.0;
    spineRig.mouthDy = 0.0;
    spineRig.mouthScale = 0.16;
    spineRig.zoom = 1.05;
    spineRig.offsetY = 0;
    spineRig.slotSwap = true;
    $('spine-slot-swap').checked = true;
    $('btn-spine-closeup').textContent = '面部特写';
    document.querySelectorAll('#spine-sliders input[data-spine]').forEach(inp => {
      const def = {gain: 1.0, mouthDy: 0.0, mouthScale: 0.16, zoom: 1.05, offsetY: 0}[inp.dataset.spine];
      inp.value = String(def);
      inp.nextElementSibling.textContent = Number(def).toFixed(inp.dataset.spine === 'offsetY' ? 0 : 2);
    });
    updateStateBadge('IDLE');
  };

  $('btn-spine-closeup').onclick = () => {
    const isClose = spineRig.zoom > 1.6;
    const targetZoom = isClose ? 1.05 : 2.10;
    const targetOffsetY = isClose ? 0 : 175;
    spineRig.zoom = targetZoom;
    spineRig.offsetY = targetOffsetY;
    const zInp = document.querySelector('#spine-sliders input[data-spine="zoom"]');
    const yInp = document.querySelector('#spine-sliders input[data-spine="offsetY"]');
    if (zInp) { zInp.value = String(targetZoom); zInp.nextElementSibling.textContent = targetZoom.toFixed(2); }
    if (yInp) { yInp.value = String(targetOffsetY); yInp.nextElementSibling.textContent = String(targetOffsetY); }
    $('btn-spine-closeup').textContent = isClose ? '面部特写' : '全身视图';
  };

  document.querySelectorAll('#live2d-sliders input[data-l2d]').forEach(inp => {
    inp.oninput = () => {
      setVisemeButtonActive('auto');
      live2d.manual.active = true;
      const v = Number(inp.value);
      live2d.manual[inp.dataset.l2d] = v;
      inp.nextElementSibling.textContent = v.toFixed(inp.dataset.l2d.startsWith('angle') ? 0 : 2);
    };
  });

  $('spine-pma').onchange = e => { spineRig.pma = e.target.checked; };
  $('spine-slot-swap').onchange = e => { spineRig.slotSwap = e.target.checked; };
  document.querySelectorAll('#spine-sliders input[data-spine]').forEach(inp => {
    inp.oninput = () => {
      const v = Number(inp.value);
      spineRig[inp.dataset.spine] = v;
      inp.nextElementSibling.textContent = v.toFixed(inp.dataset.spine === 'offsetY' ? 0 : 2);
    };
  });

  $('btn-spine-intro').onclick = () => spineRig.playAnimation('Introduce');
  $('btn-test-interrupt').onclick = () => {
    manualInterruptUntil = performance.now() + 1800;
    updateStateBadge('INTERRUPTED');
  };
}

function lerpViseme(cur, target, dt) {
  const k = 1 - Math.exp(-dt * 12);
  return {
    openness: cur.openness + (target.openness - cur.openness) * k,
    roundness: cur.roundness + (target.roundness - cur.roundness) * k,
    spread: cur.spread + (target.spread - cur.spread) * k,
    form: cur.form + (target.form - cur.form) * k,
    cheekLift: (cur.cheekLift || 0) + ((target.cheekLift || 0) - (cur.cheekLift || 0)) * k,
    pose: target.pose,
  };
}

function syntheticSpeechViseme(nowMs) {
  const seq = [
    VISEME_PRESETS.open,
    VISEME_PRESETS.shallow,
    VISEME_PRESETS.round,
    VISEME_PRESETS.open,
    VISEME_PRESETS.closed,
    VISEME_PRESETS.shallow,
  ];
  const idx = Math.floor((nowMs / 170) % seq.length);
  return seq[idx];
}

function frameLoop(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameMs) / 1000));
  lastFrameMs = now;

  if (browserTts.active && browserTts.hasStarted && !window.speechSynthesis?.speaking) {
    stopBrowserTts('done');
  }

  let userLevel = 0;
  if (forcedVisemeKey !== 'auto' && VISEME_PRESETS[forcedVisemeKey]) {
    currentViseme = lerpViseme(currentViseme, VISEME_PRESETS[forcedVisemeKey], dt);
  } else if (synthMouthOn) {
    const seq = [VISEME_PRESETS.closed, VISEME_PRESETS.round, VISEME_PRESETS.open, VISEME_PRESETS.shallow];
    const slot = Math.floor((now / 800) % seq.length);
    currentViseme = lerpViseme(currentViseme, seq[slot], dt);
  } else if (browserTts.active && (window.speechSynthesis?.speaking || (now - browserTts.startedAt) < 1000)) {
    currentViseme = lerpViseme(currentViseme, syntheticSpeechViseme(now), dt);
  } else if (audio.playing) {
    const lv = audio.sampleLevels(dt);
    currentViseme = lv.viseme;
    userLevel = lv.userRms;
  } else {
    currentViseme = lerpViseme(currentViseme, neutralViseme(), dt);
  }

  $('ai-mouth-bar').style.width = `${Math.round(currentViseme.openness * 100)}%`;
  $('ai-mouth-val').textContent = currentViseme.openness.toFixed(2);
  $('ai-viseme-label').textContent = live2d.manual.active && activeEngine === 'live2d'
    ? 'MANUAL'
    : currentViseme.pose;
  $('user-level-bar').style.width = `${Math.round(userLevel * 100)}%`;
  $('user-speaking-dot').classList.toggle('speaking', userLevel > 0.12);

  if (audio.playing && audioMode === 'theater') {
    const cur = audio.currentTimeSec();
    const dur = audio.durationSec();
    if (!seeking && dur > 0) {
      $('seek-slider').value = String(Math.round((cur / dur) * 1000));
      $('time-display').textContent = `${fmtTime(cur)} / ${fmtTime(dur)}`;
    }
    syncHudAtMs(cur * 1000);
  }

  if (activeEngine === 'live2d') live2d.update(dt, now, currentViseme);
  else spineRig.updateAndDraw(dt, currentViseme);

  requestAnimationFrame(frameLoop);
}

async function boot() {
  bindRigControls();

  $('btn-engine-live2d').onclick = () => switchEngine('live2d');
  $('btn-engine-spine').onclick = () => switchEngine('spine');
  $('btn-arm-c').onclick = () => switchArm('c_full');
  $('btn-arm-b0').onclick = () => switchArm('barge_naive');

  const setClean = on => {
    document.body.classList.toggle('clean-record', on);
    $('btn-exit-clean').hidden = !on;
  };
  $('btn-clean-mode').onclick = () => setClean(true);
  $('btn-exit-clean').onclick = () => setClean(false);
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && document.body.classList.contains('clean-record')) setClean(false);
  });

  $('btn-play-pause').onclick = async () => {
    stopBrowserTts('cancelled');
    await audio.ensureCtx();
    if (audioMode !== 'theater') {
      const data = currentArmData();
      if (data) await audio.loadUrl(data.wav_url, true);
      audioMode = 'theater';
    }
    if (audio.playing) {
      audio.pause();
      $('btn-play-pause').textContent = '▶ 继续播放';
    } else {
      audio.play();
      $('btn-play-pause').textContent = '⏸ 暂停演示';
    }
  };

  $('btn-restart').onclick = async () => {
    stopBrowserTts('cancelled');
    const data = currentArmData();
    if (!data) return;
    if (audioMode !== 'theater' || !audio.buffer) {
      audioMode = 'theater';
      await audio.loadUrl(data.wav_url, true);
    }
    audio.play(0);
    $('btn-play-pause').textContent = '⏸ 暂停演示';
  };

  $('seek-slider').oninput = () => { seeking = true; };
  $('seek-slider').onchange = () => {
    seeking = false;
    if (audioMode === 'theater' && audio.buffer) {
      const targetSec = (Number($('seek-slider').value) / 1000) * audio.durationSec();
      if (audio.playing) audio.play(targetSec);
      else {
        audio.pauseOffset = targetSec;
        syncHudAtMs(targetSec * 1000);
        $('time-display').textContent = `${fmtTime(targetSec)} / ${fmtTime(audio.durationSec())}`;
      }
    }
  };

  $('btn-play-audition').onclick = async () => {
    if (browserTts.active) {
      stopAllAuditionPlayback();
      $('btn-play-audition').textContent = '▶ 播放试听';
      $('audition-now').textContent = '已停止试听';
      setScriptStatus('idle', '已停止浏览器离线朗读');
      return;
    }
    await audio.ensureCtx();
    if (audioMode === 'audition' && audio.buffer) {
      if (audio.playing) {
        audio.pause();
        $('btn-play-audition').textContent = '▶ 继续试听';
      } else {
        audio.play();
        $('btn-play-audition').textContent = '⏸ 暂停试听';
      }
      return;
    }
    const firstOk = (auditionManifest?.items || []).find(i => i.status === 'ok');
    if (firstOk) {
      stopAllAuditionPlayback();
      audioMode = 'audition';
      $('btn-play-pause').textContent = '▶ 播放对比演示';
      await audio.loadUrl(firstOk.url, false);
      audio.play(0);
      $('btn-play-audition').textContent = '⏸ 暂停试听';
      $('audition-now').textContent = `正在试听：${firstOk.label} (${firstOk.duration_s}s)`;
      return;
    }
    $('btn-play-script-all').click();
  };

  $('script-scenario-select')?.addEventListener('change', syncInstructionUi);
  $('script-emotion-select')?.addEventListener('change', syncInstructionUi);
  $('script-instruction-input')?.addEventListener('input', () => {
    const scenEl = $('script-scenario-select');
    const emoEl = $('script-emotion-select');
    if (scenEl) scenEl.value = 'custom';
    if (emoEl) emoEl.disabled = true;
    syncInstructionUi();
  });
  syncInstructionUi();

  $('btn-play-script-all').onclick = () => {
    const rt = cnScriptData?.cases?.[0]?.runtime;
    const sec1 = rt?.sections?.[0]?.text;
    if (!sec1) {
      $('audition-now').textContent = '尚未加载到《投资人》中文剧本';
      setScriptStatus('error', '✗ 尚未加载到《投资人》中文剧本');
      return;
    }
    const voice = resolveScriptVoice($('script-voice-select')?.value || 'closure_cn');
    const instruction = resolveInstructionForItem(1, false);
    auditionTextViaTts({
      text: sec1,
      voice,
      instruction,
      label: `《${rt.story_title || '投资人'}》Sec 1`,
      triggerBtn: $('btn-play-script-all'),
    });
  };

  $('btn-stop-audition').onclick = () => {
    stopAllAuditionPlayback();
    updateStateBadge('IDLE');
    $('btn-play-audition').textContent = '▶ 播放试听';
    $('audition-now').textContent = '已停止试听';
    setScriptStatus('idle', '已停止试听');
  };
  audio.onEnded = () => {
    if (audioMode === 'theater') $('btn-play-pause').textContent = '▶ 重播对比演示';
    else {
      $('btn-play-audition').textContent = '▶ 播放试听';
      $('audition-now').textContent = '试听播放完毕';
    }
  };

  await switchEngine('live2d');
  requestAnimationFrame(frameLoop);

  const bust = Date.now();
  const cfg = await fetch(`/api/demo/config?t=${bust}`, {cache: 'no-store'}).then(r => r.json()).catch(() => ({bundles: {}}));
  demoConfig = cfg;
  renderVoiceReadiness(cfg);

  const scriptData = await fetch(`/api/demo/script?lang=zh&t=${bust}`, {cache: 'no-store'}).then(r => r.json()).catch(() => null);
  cnScriptData = scriptData;
  renderScriptPreview(scriptData);

  const manifestUrl = cfg.bundles?.showcase
    ? `/api/demo/showcase/demo_manifest.json?t=${bust}`
    : (cfg.bundles?.preview ? `/api/demo/preview/demo_manifest.json?t=${bust}` : null);

  if (manifestUrl) {
    demoManifest = await fetch(manifestUrl, {cache: 'no-store'}).then(r => r.json());
    switchArm('c_full').catch(err => {
      $('btn-play-pause').textContent = '音频加载失败';
      $('bundle-subtitle').textContent = err.message;
    });
  } else {
    $('story-title').textContent = '尚未生成演示音频';
    $('bundle-subtitle').textContent = '请运行 bash scripts/setup_closure_demo.sh 生成实机双声道对照。';
  }

  if (cfg.bundles?.audition) {
    auditionManifest = await fetch(`/api/demo/audition/audition_manifest.json?t=${bust}`, {cache: 'no-store'}).then(r => r.json());
    renderAuditionList();
  }
}

boot();

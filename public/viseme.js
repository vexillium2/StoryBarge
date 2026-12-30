export function clampViseme(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function neutralViseme() {
  return {
    openness: 0,
    roundness: 0,
    spread: 0,
    form: 0.05,
    cheekLift: 0,
    pose: 'CLOSED',
  };
}

export const VISEME_PRESETS = Object.freeze({
  closed: Object.freeze({openness: 0.0, roundness: 0, spread: 0, form: 0.05, cheekLift: 0.0, pose: 'CLOSED'}),
  round: Object.freeze({openness: 0.36, roundness: 1.0, spread: 0, form: -0.68, cheekLift: 0.0, pose: 'ROUND (u/o/不)'}),
  shallow: Object.freeze({openness: 0.22, roundness: 0, spread: 1.0, form: 0.62, cheekLift: 0.24, pose: 'SHALLOW (i/e/一)'}),
  open: Object.freeze({openness: 0.85, roundness: 0.04, spread: 0, form: 0.08, cheekLift: 0.05, pose: 'OPEN (a/啊)'}),
});

/**
 * 3-Band Spectral Formant Viseme Analyzer (0 ms external model dependency).
 * Separates Low (180-700 Hz -> u/o/"不"), Mid (700-2200 Hz -> a/"啊"),
 * and High (2200-6000 Hz -> i/s/"一") energy into smooth continuous viseme weights.
 */
export function analyzeSpectralViseme(freqBytes, sampleRate = 48000, rms = 0, prevState = null, dtSec = 1 / 60) {
  const prev = prevState || neutralViseme();
  const dt = clampViseme(Number.isFinite(dtSec) ? dtSec : 1 / 60, 0.001, 0.08);
  const voiceLevel = clampViseme((rms - 0.055) / 0.60, 0, 1);

  let targetOpen = 0;
  let targetRound = 0;
  let targetSpread = 0;
  let targetForm = 0.05;
  let targetCheekLift = 0;

  if (freqBytes && freqBytes.length > 0 && voiceLevel > 0.02) {
    const nyquist = sampleRate / 2;
    const binHz = nyquist / freqBytes.length;
    const bandEnergy = (loHz, hiHz) => {
      const i0 = Math.max(1, Math.floor(loHz / binHz));
      const i1 = Math.min(freqBytes.length - 1, Math.ceil(hiHz / binHz));
      if (i1 < i0) return 0;
      let sum = 0;
      for (let i = i0; i <= i1; i++) {
        const n = freqBytes[i] / 255;
        sum += n * n;
      }
      return sum / (i1 - i0 + 1);
    };

    const lowE = bandEnergy(180, 700);
    const midE = bandEnergy(700, 2200);
    const highE = bandEnergy(2200, 6000);
    const total = lowE + midE + highE + 1e-6;

    const lowShare = lowE / total;
    const midShare = midE / total;
    const highShare = highE / total;

    const activity = clampViseme(voiceLevel * 1.35, 0, 1);
    targetRound = clampViseme((lowShare - midShare * 0.55 - highShare * 1.15) * 2.1, 0, 1) * activity;
    targetSpread = clampViseme((highShare - lowShare * 0.65 - midShare * 0.15) * 2.3, 0, 1) * activity;
    targetOpen = clampViseme(
      voiceLevel * (0.58 + midShare * 0.72 - targetRound * 0.24 - targetSpread * 0.42),
      0,
      0.88
    );
    targetForm = clampViseme(
      0.05 + targetSpread * 0.62 - targetRound * 0.72,
      -0.72,
      0.68
    );
    targetCheekLift = clampViseme(targetSpread * 0.26 + (1 - targetRound) * targetOpen * 0.04, 0, 0.26);
  }

  const smooth = (cur, target, atk = 16, rel = 30) => {
    const rate = target > cur ? atk : rel;
    const alpha = 1 - Math.exp(-dt * rate);
    return cur + (target - cur) * alpha;
  };
  const smoothSigned = (cur, target, atk = 14, rel = 12) => {
    const rate = Math.abs(target - 0.05) > Math.abs(cur - 0.05) ? atk : rel;
    const alpha = 1 - Math.exp(-dt * rate);
    return cur + (target - cur) * alpha;
  };

  let openness = smooth(prev.openness, targetOpen, 16, 30);
  let roundness = smooth(prev.roundness, targetRound, 14, 16);
  let spread = smooth(prev.spread, targetSpread, 14, 16);
  const form = smoothSigned(prev.form, targetForm, 14, 12);
  let cheekLift = smooth(prev.cheekLift ?? 0, targetCheekLift, 12, 10);

  if (openness < 0.015) openness = 0;
  if (roundness < 0.015) roundness = 0;
  if (spread < 0.015) spread = 0;
  if (cheekLift < 0.01) cheekLift = 0;

  let pose = 'OPEN (a/啊)';
  if (openness < 0.06 && roundness < 0.12) pose = 'CLOSED';
  else if (roundness >= 0.30 && roundness >= spread) pose = 'ROUND (u/o/不)';
  else if (spread >= 0.28 && spread > roundness) pose = 'SHALLOW (i/e/一)';

  return {openness, roundness, spread, form, cheekLift, pose};
}

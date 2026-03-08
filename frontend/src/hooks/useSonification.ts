"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Web Audio sonification hook for neural network activations.
 *
 * Synth voices:
 * - Pad: sine + LPF, slow linen envelope (for h1/h2 hidden layers)
 * - Lead: dual sine + LFO-modulated LPF, percussive (for h1 bells)
 * - Soft bell: gentler lead variant (for output arpeggio)
 *
 * Routines:
 * - Pad: every 4-5s, h1 bottom 32 neurons (bass) + h2 (pad)
 * - Lead: every 0.1-1.1s, h1 bottom 32 neurons
 * - Arp: confidence-scaled interval (1-10s), output layer
 */

const SCALE = [0, 2, 3, 5, 7, 8, 10];
const LEAD_DURATION = 1.8;
const PAD_DURATION = 2.2;
const LFO_RATE = 0.5;

function quantize(midiNote: number): number {
  const octave = Math.floor(midiNote / 12);
  const degree = midiNote % 12;

  let nearestDeg = SCALE[0];
  let minDist = Math.abs(SCALE[0] - degree);

  for (const d of SCALE) {
    const dist = Math.abs(d - degree);
    if (dist < minDist) {
      minDist = dist;
      nearestDeg = d;
    }
  }

  return octave * 12 + nearestDeg;
}

function midiToFreq(midi: number): number {
  const clampedMidi = Math.max(24, Math.min(96, midi));
  return 440 * Math.pow(2, (clampedMidi - 69) / 12);
}

function rrand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function shuffleArray<T>(arr: T[]): T[] {
  const shuffled = [...arr];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function getMaxValue(arr: number[]): number {
  if (arr.length === 0) return 0;
  let max = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > max) max = arr[i];
  }
  return max;
}

type SonificationOptions = {
  enabled: boolean;
  masterVolume?: number;
};

type SonificationState = {
  isPlaying: boolean;
  audioContextState: AudioContextState | null;
  hiddenBloom: number;
  outputBloom: number;
};

export function useSonification(
  h1: number[] | null,
  h2: number[] | null,
  output: number[] | null,
  options: SonificationOptions
): SonificationState {
  const { enabled, masterVolume = 0.5 } = options;

  const audioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const padIntervalRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leadIntervalRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const arpIntervalRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduledBellsRef = useRef<Set<ReturnType<typeof setTimeout>>>(
    new Set()
  );
  const animationRef = useRef<number | null>(null);
  const h1Ref = useRef<number[]>(h1 ?? []);
  const h2Ref = useRef<number[]>(h2 ?? []);
  const outputRef = useRef<number[]>(output ?? []);
  const lastLeadTriggerRef = useRef<number>(0);
  const lastPadTriggerRef = useRef<number>(0);
  const lastArpTriggerRef = useRef<number>(0);
  const bloomValuesRef = useRef({ hidden: 0, output: 0 });

  const [state, setState] = useState<SonificationState>({
    isPlaying: false,
    audioContextState: null,
    hiddenBloom: 0,
    outputBloom: 0,
  });

  useEffect(() => {
    h1Ref.current = h1 ?? [];
  }, [h1]);

  useEffect(() => {
    h2Ref.current = h2 ?? [];
  }, [h2]);

  useEffect(() => {
    outputRef.current = output ?? [];
  }, [output]);

  const createPadVoice = useCallback(
    (freq: number, amp: number, isBass: boolean = false) => {
      const ctx = audioCtxRef.current;
      const master = masterGainRef.current;
      if (!ctx || !master || amp < 0.001) return;

      const now = ctx.currentTime;
      const attack = 0.5;
      const sustain = 1.2;
      const release = 0.5;
      const duration = attack + sustain + release;

      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = freq;

      const filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = isBass ? 400 : 800;
      filter.Q.value = isBass ? 1.2 : 0.7;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(amp, now + attack);
      gain.gain.setValueAtTime(amp, now + attack + sustain);
      gain.gain.linearRampToValueAtTime(0, now + duration);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(master);

      osc.start(now);
      osc.stop(now + duration + 0.1);

      if (isBass && freq > 60) {
        const subOsc = ctx.createOscillator();
        subOsc.type = "sine";
        subOsc.frequency.value = freq / 2;

        const subFilter = ctx.createBiquadFilter();
        subFilter.type = "lowpass";
        subFilter.frequency.value = 200;
        subFilter.Q.value = 0.5;

        const subGain = ctx.createGain();
        subGain.gain.setValueAtTime(0, now);
        subGain.gain.linearRampToValueAtTime(amp * 0.8, now + attack);
        subGain.gain.setValueAtTime(amp * 0.8, now + attack + sustain);
        subGain.gain.linearRampToValueAtTime(0, now + duration);

        subOsc.connect(subFilter);
        subFilter.connect(subGain);
        subGain.connect(master);

        subOsc.start(now);
        subOsc.stop(now + duration + 0.1);

        subOsc.onended = () => {
          subOsc.disconnect();
          subFilter.disconnect();
          subGain.disconnect();
        };
      }

      osc.onended = () => {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
      };
    },
    []
  );

  const createLeadVoice = useCallback((freq: number, amp: number) => {
    const ctx = audioCtxRef.current;
    const master = masterGainRef.current;
    if (!ctx || !master || amp < 0.001) return;

    const now = ctx.currentTime;
    const lfoRate = 0.15 + Math.random() * 0.7;
    const filterCenter = 400;
    const filterDepth = 200;
    const attack = 0.005 + Math.random() * 0.01;
    const decay = 1.8;
    const release = 0.1;
    const duration = attack + decay + release;

    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.value = freq;

    const osc2 = ctx.createOscillator();
    osc2.type = "sine";
    osc2.frequency.value = freq * 2.01;

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = 0.3;

    const mixer = ctx.createGain();
    mixer.gain.value = 0.8;

    const lfo = ctx.createOscillator();
    lfo.type = "triangle";
    lfo.frequency.value = lfoRate;

    const lfoGain = ctx.createGain();
    lfoGain.gain.value = filterDepth;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = filterCenter;
    filter.Q.value = 2;

    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(amp, now + attack);
    gain.gain.setTargetAtTime(amp * 0.1, now + attack, decay * 0.3);
    gain.gain.linearRampToValueAtTime(0, now + duration);

    osc1.connect(mixer);
    osc2.connect(harmonicGain);
    harmonicGain.connect(mixer);
    mixer.connect(filter);
    filter.connect(gain);
    gain.connect(master);

    osc1.start(now);
    osc2.start(now);
    lfo.start(now);

    osc1.stop(now + duration + 0.1);
    osc2.stop(now + duration + 0.1);
    lfo.stop(now + duration + 0.1);

    osc1.onended = () => {
      osc1.disconnect();
      osc2.disconnect();
      lfo.disconnect();
      lfoGain.disconnect();
      harmonicGain.disconnect();
      mixer.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }, []);

  const createSoftBellVoice = useCallback((freq: number, amp: number) => {
    const ctx = audioCtxRef.current;
    const master = masterGainRef.current;
    if (!ctx || !master || amp < 0.001) return;

    const now = ctx.currentTime;
    const lfoRate = 0.2 + Math.random() * 0.4;
    const filterCenter = 800;
    const filterDepth = 300;
    const attack = 0.01 + Math.random() * 0.01;
    const decay = 1.2;
    const release = 0.08;
    const duration = attack + decay + release;

    const osc1 = ctx.createOscillator();
    osc1.type = "sine";
    osc1.frequency.value = freq;

    const osc2 = ctx.createOscillator();
    osc2.type = "sine";
    osc2.frequency.value = freq * 2.01;

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.value = 0.25;

    const mixer = ctx.createGain();
    mixer.gain.value = 0.8;

    const lfo = ctx.createOscillator();
    lfo.type = "triangle";
    lfo.frequency.value = lfoRate;

    const lfoGain = ctx.createGain();
    lfoGain.gain.value = filterDepth;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = filterCenter;
    filter.Q.value = 1.5;

    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(amp, now + attack);
    gain.gain.setTargetAtTime(amp * 0.05, now + attack, decay * 0.25);
    gain.gain.linearRampToValueAtTime(0, now + duration);

    osc1.connect(mixer);
    osc2.connect(harmonicGain);
    harmonicGain.connect(mixer);
    mixer.connect(filter);
    filter.connect(gain);
    gain.connect(master);

    osc1.start(now);
    osc2.start(now);
    lfo.start(now);

    osc1.stop(now + duration + 0.1);
    osc2.stop(now + duration + 0.1);
    lfo.stop(now + duration + 0.1);

    osc1.onended = () => {
      osc1.disconnect();
      osc2.disconnect();
      lfo.disconnect();
      lfoGain.disconnect();
      harmonicGain.disconnect();
      mixer.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
  }, []);

  const createScheduledBell = useCallback(
    (freq: number, amp: number, delayTime: number) => {
      if (!audioCtxRef.current) return;

      const timeoutId = setTimeout(() => {
        scheduledBellsRef.current.delete(timeoutId);
        createSoftBellVoice(freq, amp);
        lastArpTriggerRef.current = performance.now();
      }, delayTime * 1000);

      scheduledBellsRef.current.add(timeoutId);
    },
    [createSoftBellVoice]
  );

  const clearScheduledBells = useCallback(() => {
    scheduledBellsRef.current.forEach((id) => clearTimeout(id));
    scheduledBellsRef.current.clear();
  }, []);

  const runPadRoutine = useCallback(() => {
    const h1Data = h1Ref.current;
    const h2Data = h2Ref.current;
    let triggered = false;

    const h1Bottom32 = h1Data.slice(0, 32);
    h1Bottom32.forEach((v, i) => {
      if (v > 0.02) {
        const freq = midiToFreq(quantize(i));
        createPadVoice(freq, v * 0.008 * masterVolume, true);
        triggered = true;
      }
    });

    h2Data.forEach((v, i) => {
      if (v > 0.01) {
        const freq = midiToFreq(quantize(i + 36));
        createPadVoice(freq, v * 0.0015 * masterVolume, false);
        triggered = true;
      }
    });

    if (triggered) {
      lastPadTriggerRef.current = performance.now();
    }
  }, [createPadVoice, masterVolume]);

  const runLeadRoutine = useCallback(() => {
    const h1Data = h1Ref.current;
    let triggered = false;

    const h1Bottom32 = h1Data.slice(0, 32);
    h1Bottom32.forEach((v, i) => {
      if (v > 0.06) {
        const freq = midiToFreq(quantize(i + 24));
        createLeadVoice(freq, v * 0.006 * masterVolume);
        triggered = true;
      }
    });

    if (triggered) {
      lastLeadTriggerRef.current = performance.now();
    }
  }, [createLeadVoice, masterVolume]);

  const runArpRoutine = useCallback(() => {
    const outputData = outputRef.current;
    if (!outputData.length) return;

    const activeNotes: { index: number; amp: number }[] = [];
    outputData.forEach((v, i) => {
      if (v > 0.2) {
        activeNotes.push({ index: i, amp: v });
      }
    });

    if (activeNotes.length === 0) return;

    lastArpTriggerRef.current = performance.now();

    const repetitions = Math.floor(rrand(2, 5));
    const arpPattern: typeof activeNotes = [];
    for (let r = 0; r < repetitions; r++) {
      arpPattern.push(...shuffleArray(activeNotes));
    }

    const baseInterval = 0.12;
    let accumulatedTime = 0;
    arpPattern.forEach((note) => {
      const freq = midiToFreq(quantize(note.index + 60));
      const amp = note.amp * 0.08 * masterVolume;
      createScheduledBell(freq, amp, accumulatedTime);
      accumulatedTime += baseInterval * rrand(0.7, 1.4);
    });
  }, [createScheduledBell, masterVolume]);

  const schedulePad = useCallback(() => {
    if (!enabled || !audioCtxRef.current) return;
    runPadRoutine();
    const nextInterval = rrand(4000, 5000);
    padIntervalRef.current = setTimeout(schedulePad, nextInterval);
  }, [enabled, runPadRoutine]);

  const scheduleLead = useCallback(() => {
    if (!enabled || !audioCtxRef.current) return;
    runLeadRoutine();
    const nextInterval = rrand(100, 1100);
    leadIntervalRef.current = setTimeout(scheduleLead, nextInterval);
  }, [enabled, runLeadRoutine]);

  const scheduleArp = useCallback(() => {
    if (!enabled || !audioCtxRef.current) return;
    runArpRoutine();

    const maxConfidence = getMaxValue(outputRef.current) || 0.5;
    const confidenceMultiplier = 1 + (1 - Math.max(0.1, maxConfidence)) * 4;
    const baseInterval = rrand(1000, 2000);
    const nextInterval = baseInterval * confidenceMultiplier;

    arpIntervalRef.current = setTimeout(scheduleArp, nextInterval);
  }, [enabled, runArpRoutine]);

  const initAudio = useCallback(async () => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new AudioContext();

      const compressor = audioCtxRef.current.createDynamicsCompressor();
      compressor.threshold.value = -6;
      compressor.knee.value = 6;
      compressor.ratio.value = 8;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.1;

      const master = audioCtxRef.current.createGain();
      master.gain.value = 0.9;

      master.connect(compressor);
      compressor.connect(audioCtxRef.current.destination);
      masterGainRef.current = master;
    }

    if (audioCtxRef.current.state === "suspended") {
      await audioCtxRef.current.resume();
    }

    return audioCtxRef.current;
  }, []);

  const computeEnvelope = useCallback(
    (triggerTime: number, duration: number): number => {
      if (triggerTime === 0) return 0;
      const elapsed = (performance.now() - triggerTime) / 1000;
      if (elapsed > duration) return 0;

      const attackTime = 0.01;
      if (elapsed < attackTime) {
        return elapsed / attackTime;
      }

      const decayElapsed = elapsed - attackTime;
      const decayDuration = duration - attackTime;
      return Math.exp((-4 * decayElapsed) / decayDuration);
    },
    []
  );

  const startAnimation = useCallback(() => {
    let lastUpdate = 0;
    const UPDATE_INTERVAL = 50;

    const animate = (timestamp: number) => {
      const now = performance.now();

      const leadEnv = computeEnvelope(
        lastLeadTriggerRef.current,
        LEAD_DURATION
      );
      const padEnv = computeEnvelope(lastPadTriggerRef.current, PAD_DURATION);
      const arpEnv = computeEnvelope(lastArpTriggerRef.current, LEAD_DURATION);

      const hiddenEnv = Math.max(leadEnv, padEnv) * 0.3;

      let hiddenLfo = 0;
      if (hiddenEnv > 0.01) {
        const hiddenTrigger = Math.max(
          lastLeadTriggerRef.current,
          lastPadTriggerRef.current
        );
        const lfoElapsed = (now - hiddenTrigger) / 1000;
        const phase = (lfoElapsed * LFO_RATE) % 1;
        hiddenLfo = phase < 0.5 ? phase * 2 : 2 - phase * 2;
      }
      const hiddenBloom = hiddenEnv * (0.6 + hiddenLfo * 0.4);

      let outputLfo = 0;
      if (arpEnv > 0.01) {
        const lfoElapsed = (now - lastArpTriggerRef.current) / 1000;
        const phase = (lfoElapsed * LFO_RATE) % 1;
        outputLfo = phase < 0.5 ? phase * 2 : 2 - phase * 2;
      }
      const outputBloom = arpEnv * (0.6 + outputLfo * 0.4);

      bloomValuesRef.current = { hidden: hiddenBloom, output: outputBloom };

      if (timestamp - lastUpdate > UPDATE_INTERVAL) {
        lastUpdate = timestamp;
        setState((prev) => ({
          ...prev,
          hiddenBloom,
          outputBloom,
        }));
      }

      animationRef.current = requestAnimationFrame(animate);
    };

    animationRef.current = requestAnimationFrame(animate);
  }, [computeEnvelope]);

  const stopAnimation = useCallback(() => {
    if (animationRef.current) {
      cancelAnimationFrame(animationRef.current);
      animationRef.current = null;
    }
    bloomValuesRef.current = { hidden: 0, output: 0 };
    setState((prev) => ({ ...prev, hiddenBloom: 0, outputBloom: 0 }));
  }, []);

  useEffect(() => {
    if (enabled) {
      initAudio().then(() => {
        setState({
          isPlaying: true,
          audioContextState: audioCtxRef.current?.state ?? null,
          hiddenBloom: 0,
          outputBloom: 0,
        });

        startAnimation();
        setTimeout(schedulePad, 500);
        setTimeout(scheduleLead, 200);
        setTimeout(scheduleArp, 800);
      });
    } else {
      stopAnimation();
      clearScheduledBells();

      if (padIntervalRef.current) {
        clearTimeout(padIntervalRef.current);
        padIntervalRef.current = null;
      }
      if (leadIntervalRef.current) {
        clearTimeout(leadIntervalRef.current);
        leadIntervalRef.current = null;
      }
      if (arpIntervalRef.current) {
        clearTimeout(arpIntervalRef.current);
        arpIntervalRef.current = null;
      }

      setState({
        isPlaying: false,
        audioContextState: audioCtxRef.current?.state ?? null,
        hiddenBloom: 0,
        outputBloom: 0,
      });
    }

    return () => {
      stopAnimation();
      clearScheduledBells();
      if (padIntervalRef.current) clearTimeout(padIntervalRef.current);
      if (leadIntervalRef.current) clearTimeout(leadIntervalRef.current);
      if (arpIntervalRef.current) clearTimeout(arpIntervalRef.current);
    };
  }, [
    enabled,
    initAudio,
    schedulePad,
    scheduleLead,
    scheduleArp,
    startAnimation,
    stopAnimation,
    clearScheduledBells,
  ]);

  useEffect(() => {
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
      clearScheduledBells();
      if (padIntervalRef.current) clearTimeout(padIntervalRef.current);
      if (leadIntervalRef.current) clearTimeout(leadIntervalRef.current);
      if (arpIntervalRef.current) clearTimeout(arpIntervalRef.current);
      if (audioCtxRef.current) {
        audioCtxRef.current.close();
        audioCtxRef.current = null;
      }
    };
  }, [clearScheduledBells]);

  return state;
}

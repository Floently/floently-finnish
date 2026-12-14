import { hostedVoiceEnabled, requestObumClip } from '../../shared/services/obumSpeech';
import { requestVoiceTts } from '@core/api/voice';
import { audioSession } from '../../shared/services/audioSession';

const tapSound = require('../../../components/public/sounds/ui/tap_soft.wav');
const micOnSound = require('../../../components/public/sounds/ui/mic_on.wav');
const micStartSafeSound = require('../../../components/public/sounds/ui/mic_start_safe.wav');
const micOffSound = require('../../../components/public/sounds/ui/mic_off.wav');
const errorSound = require('../../../components/public/sounds/ui/error.wav');
const successSound = require('../../../components/public/sounds/ui/success_chime.wav');

export const uiSounds = {
  tap: () => audioSession.playTransientAsset(tapSound).catch(() => false),
  micOn: () => audioSession.playTransientAsset(micOnSound).catch(() => false),
  micOnBeforeRecording: () =>
    audioSession.playRecordingStartCue(
      micStartSafeSound,
      900,
    ),
  micOff: () => audioSession.playTransientAsset(micOffSound).catch(() => false),
  error: () => audioSession.playTransientAsset(errorSound).catch(() => false),
  success: () => audioSession.playTransientAsset(successSound).catch(() => false),
};

let cancelCurrent: (() => void) | undefined;

export async function stopRoleplayAudioPlayback() {
  cancelCurrent?.();
  await audioSession.stopManagedPlayback();
}

function voicePreferenceForProfile(voiceProfile?: string): 'male' | 'female' | undefined {
  const normalized = String(voiceProfile ?? '').toLowerCase();

  // Important: check female before male because "female" contains "male".
  if (
    normalized.includes('female') ||
    normalized.includes('standard_female') ||
    normalized.includes('-f-') ||
    normalized.includes('_f_')
  ) {
    return 'female';
  }

  if (
    normalized.includes('male') ||
    normalized.includes('standard_male') ||
    normalized.includes('-m-') ||
    normalized.includes('_m_')
  ) {
    return 'male';
  }

  return undefined;
}

export async function primeRoleplayAudioPlayback() {
  const sessionWithPrime = audioSession as typeof audioSession & {
    primeWebPlayback?: () => Promise<boolean> | boolean;
  };

  if (typeof sessionWithPrime.primeWebPlayback !== 'function') {
    return true;
  }

  return sessionWithPrime.primeWebPlayback();
}

export async function speakRoleplayText(args: {
  text: string;
  voiceProfile?: string;
  selectedStyle?: string;
  speed?: number;
  onStart?: () => void;
  onFinish?: () => void;
  onUnavailable?: () => void;
}) {
  cancelCurrent?.();
  let active = true;
  let clip: string | undefined;
  const controller = hostedVoiceEnabled() ? new AbortController() : null;
  const release = () => {
    if (!active) return;
    active = false;
    controller?.abort();
    if (clip) URL.revokeObjectURL(clip);
    cancelCurrent = undefined;
  };
  cancelCurrent = release;
  const unavailable = () => {
    if (!active) return;
    release();
    args.onUnavailable?.();
  };

  try {
    await audioSession.stopManagedPlayback();
    if (!active) return false;
    const voicePreference = voicePreferenceForProfile(args.voiceProfile);
    let uri: string | undefined;
    if (controller) {
      const timeout = setTimeout(() => controller.abort(), 45000);
      try {
        const style = args.selectedStyle ?? voicePreference ?? 'default';
        clip = await requestObumClip(args.text, style, controller.signal, args.speed);
        if (!active) {
          URL.revokeObjectURL(clip);
          return false;
        }
        uri = clip;
      } finally {
        clearTimeout(timeout);
      }
    } else {
      const audio = await requestVoiceTts({
        text: args.text, mode: 'roleplay', voiceProfile: args.voiceProfile,
        voicePreference, replayable: true, speed: args.speed,
      });
      uri = audio?.url;
    }
    if (!uri) throw new Error('Missing audio');

    for (const delayMs of [0, 180, 420, 800]) {
      if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));
      if (!active) return false;
      let started = false;
      const played = await audioSession.playManaged({ uri }, {
        onStart: () => { if (active) args.onStart?.(); },
        onEnd: () => {
          if (!active) return;
          release();
          args.onFinish?.();
        },
        onFail: () => { if (started) unavailable(); },
      });
      if (played) {
        started = true;
        return true;
      }
    }
    release();
  } catch {
    unavailable();
  }
  return false;
}

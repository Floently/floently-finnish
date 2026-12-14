import { Platform } from 'react-native';
import { getAuthToken } from '@core/api/apiClient';
import { getClientDeviceHeaders } from '@core/api/deviceIdentity';
import { requestVoiceTts } from '@core/api/voice';
import { resolveApiUrl } from '@core/api/apiConfig';
import { audioSession } from '../../shared/services/audioSession';

type PlaybackCallbacks = {
  onStart?: () => void;
  onEnd?: () => void;
  onFail?: () => void;
};

type YkiDialogueTurn = {
  speakerId: 'speaker_a' | 'speaker_b';
  voicePreference: 'female' | 'male';
  voiceProfile: 'yki_standard_female' | 'yki_standard_male';
  text: string;
};

let localRequest: AbortController | null = null;

async function playObumSpeech(
  lines: Array<{ text: string; style: string }>,
  sequence: number,
  callbacks?: PlaybackCallbacks,
) {
  const request = new AbortController();
  localRequest = request;
  const clips: string[] = [];
  try {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    for (const [name, value] of Object.entries(await getClientDeviceHeaders())) {
      headers.set(name, value);
    }
    const token = getAuthToken();
    if (!token) throw new Error('Sign in to listen.');
    headers.set('Authorization', 'Bearer ' + token);
    const endpoint = resolveApiUrl('/api/v1/voice/obumspeech');
    if (!/^https:\/\//.test(endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(endpoint)) {
      throw new Error('Secure audio connection required.');
    }
    // The local model runs one job at a time. Prepare dialogue in turn order.
    for (const { text, style } of lines) {
      if (sequence !== playbackSequence) return;
      const response = await fetch(endpoint, {
        method: 'POST', headers, signal: request.signal, redirect: 'error', cache: 'no-store',
        body: JSON.stringify({ text, style, locale: 'fi-FI', speed: 0.9 }),
      });
      if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'audio/wav') {
        throw new Error('Audio unavailable.');
      }
      clips.push(URL.createObjectURL(await response.blob()));
    }
    for (let i = 0; i < clips.length; i++) {
      if (sequence !== playbackSequence) return;
      if (!await playManagedUntilEnd(clips[i], i === 0 ? callbacks?.onStart : undefined, true)) {
        throw new Error('Playback unavailable.');
      }
      if (i + 1 < clips.length) await new Promise(resolve => setTimeout(resolve, 180));
    }
    if (sequence === playbackSequence) callbacks?.onEnd?.();
  } finally {
    clips.forEach(url => URL.revokeObjectURL(url));
    if (localRequest === request) localRequest = null;
  }
}

let playbackSequence = 0;
let cancelActiveSegmentWait: (() => void) | null = null;

function stripDialogueMarker(line: string): string {
  return line.replace(/^[\s]*—[\s]*/, '').trim();
}

/**
 * Compatibility parser for the current YKI practice bank.
 *
 * Protected multi-speaker YKI tasks are stored as one `audio_script` where
 * every speaker turn starts on a new line with an em dash. Require at least
 * four such turns so ordinary card text, hyphenated lists, and single-speaker
 * narration cannot accidentally enter the dialogue path.
 *
 * Until the backend task contract gains explicit speaker objects, turn parity
 * is a stable two-speaker contract: A speaks turns 1/3/5..., B speaks 2/4/6....
 */
export function parseYkiDialogueTurns(text: string): YkiDialogueTurn[] | null {
  const lines = String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 4 || !lines.every((line) => /^—\s*/.test(line))) {
    return null;
  }

  const turns = lines
    .map(stripDialogueMarker)
    .filter(Boolean)
    .map<YkiDialogueTurn>((turnText, index) => {
      const speakerA = index % 2 === 0;
      return {
        speakerId: speakerA ? 'speaker_a' : 'speaker_b',
        voicePreference: speakerA ? 'female' : 'male',
        voiceProfile: speakerA ? 'yki_standard_female' : 'yki_standard_male',
        text: turnText,
      };
    });

  return turns.length >= 4 ? turns : null;
}

async function synthesizeYkiSegment(turn: YkiDialogueTurn) {
  return requestVoiceTts({
    text: turn.text,
    mode: 'yki',
    voicePreference: turn.voicePreference,
    voiceProfile: turn.voiceProfile,
    replayable: true,
    speed: 0.9,
  });
}

async function synthesizeDefaultText(text: string) {
  // Preserve the historical shared fallback contract used by cards and other
  // callers. Only detected YKI dialogue turns use the YKI multi-voice path.
  return requestVoiceTts({
    text,
    mode: 'cards',
    voicePreference: 'female',
    replayable: true,
    speed: 0.9,
  });
}

async function playManagedUntilEnd(
  uri: string,
  onStart?: () => void,
  blob = false,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let settled = false;

    const finish = (completed: boolean) => {
      if (settled) return;
      settled = true;
      if (cancelActiveSegmentWait === cancel) {
        cancelActiveSegmentWait = null;
      }
      resolve(completed);
    };

    const cancel = () => finish(false);
    cancelActiveSegmentWait = cancel;

    void audioSession
      .playManaged(
        { uri: blob ? uri : resolveApiUrl(uri) },
        {
          onStart,
          onEnd: () => finish(true),
          onFail: () => finish(false),
        },
      )
      .then((started) => {
        if (!started) finish(false);
      })
      .catch(() => finish(false));
  });
}

async function playYkiDialogueSequence(
  turns: YkiDialogueTurn[],
  callbacks: PlaybackCallbacks | undefined,
  sequenceId: number,
): Promise<void> {
  // Generate all speaker segments before playback. This avoids a network/TTS
  // pause between every conversational turn while retaining ordered playback.
  const generated = await Promise.all(turns.map(synthesizeYkiSegment));

  if (sequenceId !== playbackSequence) return;
  if (generated.some((item) => !item?.url)) {
    callbacks?.onFail?.();
    return;
  }

  for (let index = 0; index < generated.length; index += 1) {
    if (sequenceId !== playbackSequence) return;
    const audio = generated[index];
    if (!audio?.url) {
      callbacks?.onFail?.();
      return;
    }

    const played = await playManagedUntilEnd(
      audio.url,
      index === 0 ? callbacks?.onStart : undefined,
    );

    if (!played) {
      if (sequenceId === playbackSequence) callbacks?.onFail?.();
      return;
    }

    if (index < generated.length - 1) {
      // A short turn boundary sounds natural while remaining clearly one task.
      await new Promise((resolve) => setTimeout(resolve, 180));
    }
  }

  if (sequenceId === playbackSequence) callbacks?.onEnd?.();
}

export const audioPlayer = {
  async playAsync(
    uri: string,
    callbacks?: PlaybackCallbacks,
  ) {
    const resolvedUri = resolveApiUrl(uri);
    const started = await audioSession.playManaged({ uri: resolvedUri }, callbacks);
    if (!started) {
      throw new Error('AUDIO_PLAYBACK_UNAVAILABLE');
    }
  },

  /**
   * Generate TTS audio for text and play it.
   *
   * Backwards-compatible default behavior remains the historical card/narrator
   * fallback. Only the protected four-turn em-dash YKI dialogue shape is split
   * into stable alternating female/male voices.
   */
  async playTextAsync(
    text: string,
    callbacks?: PlaybackCallbacks,
  ): Promise<void> {
    const sequenceId = ++playbackSequence;
    localRequest?.abort();
    cancelActiveSegmentWait?.();
    cancelActiveSegmentWait = null;

    try {
      const dialogueTurns = parseYkiDialogueTurns(text);
      if (Platform.OS === 'web' && process.env.EXPO_PUBLIC_OBUMSPEECH_ENABLED === '1') {
        const lines = dialogueTurns
          ? dialogueTurns.map(turn => ({ text: turn.text, style: turn.voicePreference }))
          : [{ text, style: 'default' }];
        await playObumSpeech(lines, sequenceId, callbacks);
        return;
      }
      if (dialogueTurns) {
        await playYkiDialogueSequence(dialogueTurns, callbacks, sequenceId);
        return;
      }

      const tts = await synthesizeDefaultText(text);
      if (!tts?.url || sequenceId !== playbackSequence) {
        if (sequenceId === playbackSequence) callbacks?.onFail?.();
        return;
      }

      const played = await playManagedUntilEnd(
        tts.url,
        callbacks?.onStart,
      );

      if (!played) {
        if (sequenceId === playbackSequence) callbacks?.onFail?.();
        return;
      }

      if (sequenceId === playbackSequence) callbacks?.onEnd?.();
    } catch {
      if (sequenceId === playbackSequence) callbacks?.onFail?.();
    }
  },

  async stopAsync() {
    playbackSequence += 1;
    localRequest?.abort();
    cancelActiveSegmentWait?.();
    cancelActiveSegmentWait = null;
    await audioSession.stopManagedPlayback();
  },
};

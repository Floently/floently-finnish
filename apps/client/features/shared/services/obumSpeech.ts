import { Platform } from 'react-native';
import { getAuthToken } from '@core/api/apiClient';
import { getClientDeviceHeaders } from '@core/api/deviceIdentity';
import { resolveApiUrl } from '@core/api/apiConfig';

import { createObumSpeech } from './obumSpeechWeb';

const speech = createObumSpeech({
  endpoint: () => resolveApiUrl('/api/v1/voice/obumspeech'),
  session: getAuthToken,
  deviceHeaders: getClientDeviceHeaders,
});

export const finnishVoices = (signal: AbortSignal) => speech.voices('fi-FI', signal);

export function hostedVoiceEnabled() {
  return Platform.OS === 'web' && process.env.EXPO_PUBLIC_OBUMSPEECH_ENABLED === '1';
}

// The calling player owns this object URL until playback ends or is cancelled.
export async function requestObumClip(
  text: string, style: string, signal: AbortSignal, speed = 0.9,
): Promise<string> {
  const clip = await speech.speak({ text, style, locale: 'fi-FI', speed }, signal);
  return URL.createObjectURL(clip);
}

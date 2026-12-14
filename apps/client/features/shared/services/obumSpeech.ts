import { Platform } from 'react-native';
import { getAuthToken } from '@core/api/apiClient';
import { getClientDeviceHeaders } from '@core/api/deviceIdentity';
import { resolveApiUrl } from '@core/api/apiConfig';

export function hostedVoiceEnabled() {
  return Platform.OS === 'web' && process.env.EXPO_PUBLIC_OBUMSPEECH_ENABLED === '1';
}

// The calling player owns this object URL until playback ends or is cancelled.
export async function requestObumClip(
  text: string, style: string, signal: AbortSignal, speed = 0.9,
): Promise<string> {
  const token = getAuthToken();
  if (!token || signal.aborted) throw new Error('Sign in to listen.');
  const headers = new Headers({ 'Content-Type': 'application/json' });
  for (const [name, value] of Object.entries(await getClientDeviceHeaders())) {
    headers.set(name, value);
  }
  headers.set('Authorization', 'Bearer ' + token);
  const endpoint = resolveApiUrl('/api/v1/voice/obumspeech');
  if (!/^https:\/\//.test(endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(endpoint)) {
    throw new Error('Secure audio connection required.');
  }
  const response = await fetch(endpoint, {
    method: 'POST', headers, signal, redirect: 'error', cache: 'no-store',
    body: JSON.stringify({ text, style, locale: 'fi-FI', speed }),
  });
  if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'audio/wav') {
    throw new Error('Audio unavailable.');
  }
  const clip = await response.blob();
  if (signal.aborted || token !== getAuthToken() || !clip.size || clip.size > 16_000_000) {
    throw new Error('Audio unavailable.');
  }
  return URL.createObjectURL(clip);
}

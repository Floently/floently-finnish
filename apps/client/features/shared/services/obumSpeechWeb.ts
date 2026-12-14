// ObumSpeech R21. Bind to a trusted application's authenticated proxy, never a worker key.
export type SpeechVoice = { id: string; name: string; portrait?: string };
type Binding = {
  endpoint: () => string;
  session: () => string | null | undefined;
  deviceHeaders?: () => Promise<Record<string, string>>;
};
type Render = { locale: string; text: string; style: string; speed?: number };
type Catalogue = {
  locale_names?: Record<string, Record<string, unknown>>;
  identities?: Record<string, { portrait?: unknown }>;
};

// Adapted from Floently Read voiceService.ts at 16d918f2cd3ef5be0ef3c214a6f0c9d2b89cd985.
export function listVoices(catalogue: Catalogue, locale: string): SpeechVoice[] {
  const result: SpeechVoice[] = [];
  if (!/^[a-z]{2}-[A-Z]{2}$/.test(locale)) throw new Error('Unsupported locale');
  for (const [id, name] of Object.entries(catalogue?.locale_names?.[locale] ?? {})) {
    if (!/^[FM][1-5]$/.test(id) || typeof name !== 'string' || !name.trim() || name.length > 40) continue;
    const image = catalogue.identities?.[id]?.portrait;
    const portrait = typeof image === 'string' && image.length <= 64000 &&
      /^data:image\/webp;base64,[a-zA-Z0-9+/]+=*$/.test(image) ? image : undefined;
    result.push({ id, name, portrait });
  }
  if (!result.length) throw new Error('No voices for this language');
  return result;
}

export function createObumSpeech(binding: Binding) {
  async function request(signal: AbortSignal, input?: Render) {
    const token = binding.session();
    if (!token || signal.aborted) throw new Error('Sign in to listen.');
    const endpoint = new URL(binding.endpoint());
    if (endpoint.username || endpoint.password || !(endpoint.protocol === 'https:' ||
      (endpoint.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(endpoint.hostname)))) {
      throw new Error('Secure audio connection required.');
    }
    const headers = new Headers(await binding.deviceHeaders?.());
    headers.set('Authorization', 'Bearer ' + token);
    if (input) headers.set('Content-Type', 'application/json');
    const check = () => {
      if (signal.aborted || token !== binding.session()) throw new Error('Session changed.');
    };
    check();
    const response = await fetch(endpoint.href, {
      method: input ? 'POST' : 'GET', headers, signal, redirect: 'error', cache: 'no-store',
      body: input ? JSON.stringify({ text: input.text, locale: input.locale, style: input.style, speed: input.speed }) : undefined,
    });
    check();
    const limit = input ? 16_000_000 : 128_000;
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !==
      (input ? 'audio/wav' : 'application/json') || Number(response.headers.get('content-length')) > limit) {
      throw new Error('Speech unavailable.');
    }
    const data = await response.blob();
    check();
    if (!data.size || data.size > limit) throw new Error('Invalid speech response.');
    return data;
  }

  return {
    async voices(locale: string, signal: AbortSignal) {
      const session = binding.session();
      const raw = await (await request(signal)).text();
      if (signal.aborted || session !== binding.session()) throw new Error('Session changed.');
      return listVoices(JSON.parse(raw), locale);
    },
    speak(input: Render, signal: AbortSignal) { return request(signal, input); },
  };
}

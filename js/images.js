// "Show me a picture of …": JARVIS creates the picture with OpenAI's image model (the phone talks only to OpenAI, so it
// can't load pictures from other sites). The result is shown in an overlay panel, labelled as AI-generated.
import { API, OpenAIError } from './openai.js';

export const IMAGE_MODELS = ['gpt-image-1-mini', 'gpt-image-1'];
export const IMAGE_COST = 0.01; // estimate for one low-quality 1024x1024 picture; the OpenAI usage page is the authority

/** A data: URL for base64 image bytes, or null if it isn't clean base64. Pure; tested. */
export function imageUrl(b64, format = 'png') {
  const s = String(b64 || '');
  return s.length > 40 && /^[A-Za-z0-9+/]+={0,2}$/.test(s) ? `data:image/${format === 'jpeg' ? 'jpeg' : format === 'webp' ? 'webp' : 'png'};base64,${s}` : null;
}

export async function generateImage({ key, prompt, fetchImpl = fetch.bind(globalThis) }) {
  if (!key) throw new OpenAIError('JARVIS is locked: enter your PIN.', 503);
  let last = null;
  for (const model of IMAGE_MODELS) {
    let r;
    try {
      r = await fetchImpl(`${API}/images/generations`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, prompt: String(prompt).slice(0, 1000), size: '1024x1024', quality: 'low', n: 1 }), signal: AbortSignal.timeout(90000) });
    } catch (e) { throw new OpenAIError(`Could not reach OpenAI: ${e.message}`, 502); }
    const data = await r.json().catch(() => ({}));
    const url = r.ok && imageUrl(data?.data?.[0]?.b64_json, data?.output_format);
    if (url) return url;
    const msg = data?.error?.message || `OpenAI error ${r.status}`;
    last = new OpenAIError(/verif/i.test(msg) ? 'OpenAI needs your organisation verified before it will make pictures (platform.openai.com › Settings › Organization).' : msg, r.status);
    if (!(r.status === 404 || (r.status === 400 && /model/i.test(msg)))) break; // only an unknown model tries the next one
  }
  throw last || new OpenAIError('No picture came back.', 500);
}

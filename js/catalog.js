// Models and published prices (USD per 1M tokens unless noted), shared with the desktop JARVIS (app/catalog.js).
// Checked 17 Dec 2026. Prices change: update here only. null = not verified (cost then shows "n/a").

export const REASONING = [
  { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', tier: 'Flagship', in: 8.0, cached: null, out: 40.0 },
  { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', tier: 'Default', in: 2.0, cached: 0.10, out: 10.0, noNone: true },
  { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', tier: 'Fast', in: 1.0, cached: null, out: 5.0 },
  { id: 'gpt-6-luna', label: 'GPT-6 Luna', tier: 'Budget', in: 0.10, cached: null, out: 0.50 },
];

export const VOICE = [
  { id: 'gpt-realtime-2.1', label: 'GPT-Realtime 2.1', tier: 'Default',
    text: { in: 4.0, cached: 0.40, out: 24.0 }, audio: { in: 32.0, cached: 0.40, out: 64.0 }, image: { in: 5.0, cached: 0.50 } },
  { id: 'gpt-realtime-2.1-mini', label: 'GPT-Realtime 2.1 mini', tier: 'Budget',
    text: { in: 0.60, cached: 0.06, out: 2.40 }, audio: { in: 10.0, cached: 0.30, out: 20.0 }, image: { in: 0.80, cached: 0.08 } },
];

export const VOICES = ['cedar', 'marin', 'ash', 'echo', 'verse', 'ballad', 'sage', 'alloy', 'coral', 'shimmer'];
export const EFFORTS = ['low', 'medium', 'high'];
export const CHECKED = '17 Dec 2026';

const M = 1e6;
const num = (v) => (Number.isFinite(+v) && +v > 0 ? +v : 0);

/** Responses API call cost. null when the model has no verified price. Pure; tested. */
export function reasoningCost(model, usage) {
  const m = REASONING.find((x) => x.id === model);
  if (!m) return null;
  const tin = num(usage?.input_tokens), tout = num(usage?.output_tokens);
  const cached = Math.min(tin, num(usage?.input_tokens_details?.cached_tokens));
  const cachedRate = m.cached == null ? m.in : m.cached; // unknown cached rate: charge full rate (never under-report)
  return ((tin - cached) * m.in + cached * cachedRate + tout * m.out) / M;
}

/** Realtime voice cost from a response.done usage object. null when a needed price is not verified. Pure; tested. */
export function voiceCost(model, usage) {
  const m = VOICE.find((x) => x.id === model);
  if (!m) return null;
  const id = usage?.input_token_details || {}, od = usage?.output_token_details || {};
  const cd = id.cached_tokens_details || {};
  let inText = num(id.text_tokens), inAudio = num(id.audio_tokens);
  const inImage = num(id.image_tokens);
  if (!inText && !inAudio && !inImage) inAudio = num(usage?.input_tokens);
  let outText = num(od.text_tokens), outAudio = num(od.audio_tokens);
  if (!outText && !outAudio) outAudio = num(usage?.output_tokens);
  const cText = Math.min(inText, num(cd.text_tokens)), cAudio = Math.min(inAudio, num(cd.audio_tokens)), cImage = Math.min(inImage, num(cd.image_tokens));
  let cost = (inText - cText) * m.text.in + cText * m.text.cached + outText * m.text.out;
  cost += (inAudio - cAudio) * m.audio.in + cAudio * m.audio.cached + outAudio * m.audio.out;
  cost += (inImage - cImage) * m.image.in + cImage * m.image.cached;
  return cost / M;
}

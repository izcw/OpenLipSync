import type { Language } from './openlipsync.js';
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));

// Gap is measured between the two central incisal edges in mouth widths.
// A narrow tongue constriction can coexist with parted lips and near occlusion.
export function articulate(language: Language, key: string, tongue: number[], lips: number[]) {
  // Keep the narrow palatal opening without pulling the entire rim sideways.
  if (language === 'zh-CN' && ['x', 'j', 'q', 'i'].includes(key)) {
    const extension = Math.max(0, lips[1] - 1);
    lips[1] = Math.min(1, lips[1]) + 0.028 * Math.tanh(extension / 0.08);
    lips[0] *= 1 - 0.23 * ease(lips[0] / 0.08);
  }
  // A spread Cantonese /i/ and the /i/ in American English should not
  // stretch the same distance as a fully voiced open vowel.
  if (language !== 'zh-CN' && lips[1] > 1.04) {
    const cap = language === 'yue-HK' ? 0.042 : 0.054;
    lips[1] = 1.04 + cap * Math.tanh((lips[1] - 1.04) / cap);
  }
  const [gap, , purse, contact, jawPrep = 0] = lips;
  const [tip, blade, , place] = tongue;
  const active = ease(gap / 0.048);
  const retro = language === 'zh-CN' && ['sh', 'zh', 'ch', 'r', '-i（后）'].includes(key);
  const narrow = ease((Math.max(tip, blade) - 0.38) / 0.43) * (1 - ease((gap - 0.07) / 0.09));
  const constriction = retro ? active : narrow;
  if (retro) {
    lips[2] += 0.014 * active;
    lips[1] -= 0.018 * active;
    tongue[0] = Math.min(0.97, tip + 0.045 * active);
    tongue[3] = Math.max(-0.94, place - 0.035 * active);
  }
  const free = gap * (0.54 + 0.22 * ease(gap / 0.28)) + 0.15 * Math.max(0, purse);
  const slit = 0.009 + 0.056 * gap;
  const dental = free + (slit - free) * constriction;
  // Interdental fricatives need clearance for a narrow, forward tip. Keep
  // lip-to-tooth contact and the preparatory mandibular motion independent.
  const interdental = language === 'en-US' ? ease((place - 0.88) / 0.085) * active : 0;
  const clearance = dental + (Math.min(0.047, gap * 0.61) - dental) * interdental;
  lips[4] = Math.max(0, jawPrep, clearance + (0.019 - clearance) * contact);
}

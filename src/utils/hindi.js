'use strict';

// Maps Hindi number words to their numeric values.
// Longer phrases must be checked before shorter ones to avoid partial matches.
const HINDI_NUMBERS = [
  ['ek hazaar', 1000],
  ['do hazaar', 2000],
  ['paanch sau', 500],
  ['teen sau', 300],
  ['do sau', 200],
  ['dedh sau', 150],
  ['dhai sau', 250],
  ['nabbe', 90],
  ['assi', 80],
  ['sattar', 70],
  ['saath', 60],
  ['pachaas', 50],
  ['chaalees', 40],
  ['tees', 30],
  ['pachees', 25],
  ['bees', 20],
  ['unnis', 19],
  ['atharah', 18],
  ['satrah', 17],
  ['solah', 16],
  ['pandrah', 15],
  ['chaudah', 14],
  ['terah', 13],
  ['barah', 12],
  ['gyarah', 11],
  ['das', 10],
  ['nau', 9],
  ['aath', 8],
  ['saat', 7],
  ['chhe', 6],
  ['paanch', 5],
  ['char', 4],
  ['teen', 3],
  ['do', 2],
  ['ek', 1],
  ['sau', 100],
  ['hazaar', 1000],
];

// Fractional modifiers applied on top of base numbers
const FRACTIONAL_PREFIX = [
  ['saadhe', 0.5],  // saadhe X = X + 0.5
  ['paune', -0.25], // paune X = X - 0.25
  ['sawa', 0.25],   // sawa X = X + 0.25 (sawa = 1.25 when no base given)
];

const DIRECT_FRACTIONS = [
  ['dedh', 1.5],
  ['dhai', 2.5],
  ['aadha', 0.5],
  ['paav', 0.25],
  ['paao', 0.25],
];

/**
 * Try to parse a Hindi/Hinglish number phrase from text.
 * Returns null if no Hindi number found, otherwise returns the numeric value.
 */
function parseHindiNumber(text) {
  const lower = text.toLowerCase().trim();

  // Direct fractions (no base needed)
  for (const [word, val] of DIRECT_FRACTIONS) {
    if (lower.includes(word)) {
      return val;
    }
  }

  // Fractional prefix + base number
  for (const [prefix, delta] of FRACTIONAL_PREFIX) {
    if (lower.startsWith(prefix + ' ')) {
      const rest = lower.slice(prefix.length + 1);
      const base = resolveHindiInteger(rest);
      if (base !== null) return base + delta;
    }
  }

  return resolveHindiInteger(lower);
}

function resolveHindiInteger(text) {
  for (const [word, val] of HINDI_NUMBERS) {
    if (text === word || text.startsWith(word + ' ') || text.endsWith(' ' + word) || text.includes(' ' + word + ' ')) {
      return val;
    }
  }
  // Plain numeric string
  const n = parseFloat(text);
  if (!isNaN(n)) return n;
  return null;
}

/**
 * Replace all Hindi number words in a string with their digit equivalents.
 * Useful for pre-processing before regex extraction.
 */
function replaceHindiNumbers(text) {
  let result = text.toLowerCase();

  // Direct fractions first
  for (const [word, val] of DIRECT_FRACTIONS) {
    result = result.replace(new RegExp(`\\b${word}\\b`, 'g'), String(val));
  }

  // Long phrases before short to avoid partial replacement
  for (const [word, val] of HINDI_NUMBERS) {
    result = result.replace(new RegExp(`\\b${word}\\b`, 'g'), String(val));
  }

  return result;
}

/**
 * Detect YES/NO signals in a transcript for awaiting_confirmation state.
 * Returns 'yes', 'no', or null.
 */
function detectYesNo(transcript) {
  const t = transcript.toLowerCase().trim();
  const YES = ['haan', 'sahi', 'correct', 'ha', 'ok', 'theek hai', 'bilkul', '✅', '👍'];
  const NO = ['nahi', 'galat', 'wrong', 'nope', 'nahi yaar', '❌', '👎'];

  for (const w of YES) {
    if (t.includes(w)) return 'yes';
  }
  for (const w of NO) {
    if (t.includes(w)) return 'no';
  }
  return null;
}

/**
 * Detect correction signals in a transcript.
 * Returns signal type string or null.
 */
function detectCorrectionSignal(transcript) {
  const t = transcript.toLowerCase().trim();
  if (t.startsWith('nahi') || t.includes('galat tha') || t.includes('actually') || t.includes('theek karo') || t.includes('change karo')) {
    return 'correction';
  }
  if (t.includes('undo') || t.includes('wapas') || t.includes('cancel')) {
    return 'undo';
  }
  return null;
}

module.exports = { parseHindiNumber, replaceHindiNumbers, detectYesNo, detectCorrectionSignal };

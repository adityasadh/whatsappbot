'use strict';

const db = require('../services/database');
const whatsapp = require('../services/whatsapp');
const stateManager = require('../conversation/stateManager');
const logger = require('../utils/logger');

const WELCOME_MESSAGE = `Namaskar! Main Ai Munim hoon — aapka dukaan assistant. 🙏
Main stock, udhaar, aur bikri sab track karta hoon — voice note ya text dono se.

Shuru karte hain! Aapke 5-10 sabse zyada bikne wale products ke naam batayein.
Jaise: Maggi, Parle-G, Lays, Surf Excel — ek saath likh sakte ho.`;

const GREETINGS = ['hi', 'hello', 'hii', 'hey', 'helo', 'namaskar', 'namaste', 'haan', 'ok', 'okay', 'start', 'shuru'];

/**
 * Send welcome message and start onboarding for a new user.
 */
async function startOnboarding(user) {
  await whatsapp.sendText(user.whatsapp_number, WELCOME_MESSAGE);
  logger.info('Onboarding started', { userId: user.id });
}

/**
 * Handle incoming message during onboarding flow.
 * onboarding_step 1 = collecting products
 * onboarding_step 2 = collecting customers
 * onboarding_step 3 = complete
 */
async function handleOnboardingMessage(user, transcript) {
  const step = user.onboarding_step;

  if (step === 1) {
    return await handleProductCollection(user, transcript);
  } else if (step === 2) {
    return await handleCustomerCollection(user, transcript);
  }

  // step 3 or unexpected — transition to idle
  await db.updateUser(user.id, { conversation_state: 'idle', onboarding_step: 3 });
  return { responseText: 'Sab set ho gaya! Bolo — kya kaam hai? 😊', wasSuccessful: true };
}

async function handleProductCollection(user, transcript) {
  // Parse product names from the transcript (simple split on common separators)
  // If it's just a greeting, re-send the welcome prompt
  if (GREETINGS.includes(transcript.toLowerCase().trim())) {
    return {
      responseText: `Aapke sabse zyada bikne wale products ke naam batayein.\nJaise: Maggi, Parle-G, Lays, Surf Excel`,
      wasSuccessful: false,
    };
  }

  const products = extractItemNames(transcript);

  if (!products.length) {
    return {
      responseText: 'Koi product naam nahi mila. Ek baar products ke naam batao — jaise "Maggi, Parle-G, Lays".',
      wasSuccessful: false,
    };
  }

  // Insert into inventory (qty 0) and store_memory
  for (const product of products) {
    await Promise.all([
      db.upsertInventoryItem(user.id, product, 0),
      db.upsertStoreMemory(user.id, { memoryType: 'product', keyPhrase: product, resolvedValue: product, confidence: 0.8 }),
    ]);
  }

  await db.updateUser(user.id, { onboarding_step: 2 });

  return {
    responseText: `Perfect, ${products.length} products note kar liye (${products.join(', ')}).\n\nInke koi khaas naam use karte ho? Jaise "wali chai" ya "GG" type? Nahi toh "nahi" bolein aur hum aage badhenge.`,
    wasSuccessful: true,
  };
}

async function handleCustomerCollection(user, transcript) {
  const lower = transcript.toLowerCase().trim();

  // If they say they have no customers or skip
  if (SKIP_WORDS.includes(lower) || lower.startsWith('nahi') || lower.startsWith('nhi')) {
    await db.updateUser(user.id, { onboarding_step: 3, conversation_state: 'idle' });
    return {
      responseText: 'Theek hai! Ab main ready hoon. Bolo — kya kaam hai? 😊',
      wasSuccessful: true,
    };
  }

  const customers = extractItemNames(transcript);

  if (!customers.length) {
    await db.updateUser(user.id, { onboarding_step: 3, conversation_state: 'idle' });
    return {
      responseText: 'Ho gaya! Ab main ready hoon. Bolo — kya kaam hai? 😊',
      wasSuccessful: true,
    };
  }

  for (const customer of customers) {
    await db.upsertStoreMemory(user.id, {
      memoryType: 'customer',
      keyPhrase: customer,
      resolvedValue: customer,
      confidence: 0.8,
    });
  }

  await db.updateUser(user.id, { onboarding_step: 3, conversation_state: 'idle' });

  return {
    responseText: `Ho gaya! ${customers.length} customers note kar liye. Ab main ready hoon. Bolo — kya kaam hai? 😊`,
    wasSuccessful: true,
  };
}

const SKIP_WORDS = ['nahi', 'nhi', 'no', 'skip', 'nope', 'mat', 'baad', 'baad mein'];

/**
 * Extract individual item/name tokens from a free-form transcript.
 * Splits on commas, "aur", newlines, spaces (for voice transcripts), and filters noise.
 */
function extractItemNames(text) {
  // First try comma/aur splits — preferred for typed input
  const bySeparator = text
    .split(/,|\baur\b|\band\b|\n|;/)
    .map(s => s.trim())
    .filter(s => s.length > 1 && s.length < 60 && !SKIP_WORDS.includes(s.toLowerCase()));

  if (bySeparator.length > 1) return bySeparator;

  // Fallback: split on spaces for voice transcripts like "Maggi Parle-G Lays"
  // Only use if no separators found and multiple words present
  const words = text.trim().split(/\s+/);
  if (words.length > 1) {
    // Treat each word as a separate product — common in voice onboarding
    return words.filter(w => w.length > 1 && w.length < 40 && !SKIP_WORDS.includes(w.toLowerCase()));
  }

  return bySeparator;
}

module.exports = { startOnboarding, handleOnboardingMessage };

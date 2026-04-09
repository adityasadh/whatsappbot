'use strict';

const db = require('../services/database');
const whatsapp = require('../services/whatsapp');
const claude = require('../services/claude');
const logger = require('../utils/logger');

const WELCOME_MESSAGE = `Namaskar! Main Ai Munim hoon — aapka dukaan assistant. 🙏
Main stock, udhaar, aur bikri sab track karta hoon — voice note ya text dono se.

Shuru karte hain! Aapke 5-10 sabse zyada bikne wale products ke naam batayein.
Jaise: Maggi, Parle-G, Lays, Surf Excel — ek saath bolo ya likho.`;

async function startOnboarding(user) {
  await whatsapp.sendText(user.whatsapp_number, WELCOME_MESSAGE);
  logger.info('Onboarding started', { userId: user.id });
}

async function handleOnboardingMessage(user, transcript) {
  const step = user.onboarding_step;
  if (step === 1) return await handleProductCollection(user, transcript);
  if (step === 2) return await handleCustomerCollection(user, transcript);

  await db.updateUser(user.id, { conversation_state: 'idle', onboarding_step: 3 });
  return { responseText: 'Sab set ho gaya! Bolo — kya kaam hai? 😊', wasSuccessful: true };
}

async function handleProductCollection(user, transcript) {
  const products = await claude.parseOnboardingList(transcript, 'products');

  if (!products.length) {
    return {
      responseText: 'Koi product naam nahi mila. Ek baar products ke naam batao — jaise "Maggi, Parle-G, Lays".',
      wasSuccessful: false,
    };
  }

  for (const product of products) {
    await Promise.all([
      db.upsertInventoryItem(user.id, product, 0),
      db.upsertStoreMemory(user.id, { memoryType: 'product', keyPhrase: product, resolvedValue: product, confidence: 0.8 }),
    ]);
  }

  await db.updateUser(user.id, { onboarding_step: 2 });

  return {
    responseText: `Perfect, ${products.length} products note kar liye (${products.join(', ')}).\n\nAb jinke saath udhaar ka kaam hai unke naam batao. Nahi hai toh "nahi" bolo.`,
    wasSuccessful: true,
  };
}

async function handleCustomerCollection(user, transcript) {
  const customers = await claude.parseOnboardingList(transcript, 'customers');

  if (!customers.length) {
    // Claude returned empty — means it detected a skip/nahi/no
    await db.updateUser(user.id, { onboarding_step: 3, conversation_state: 'idle' });
    return {
      responseText: 'Theek hai! Ab main ready hoon. Bolo — kya kaam hai? 😊',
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

module.exports = { startOnboarding, handleOnboardingMessage };

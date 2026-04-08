'use strict';

const db = require('../services/database');
const claude = require('../services/claude');
const feedbackProcessor = require('../memory/feedbackProcessor');
const stateManager = require('../conversation/stateManager');
const logger = require('../utils/logger');

/**
 * Handle correction intent.
 * Identifies the last successful action from conversations_log,
 * reverses it, and applies the corrected values.
 */
async function handleCorrection(user, parsed, storeContext, lastLogId) {
  try {
    const lastLog = await db.getLastSuccessfulTransaction(user.id);
    if (!lastLog) {
      await stateManager.resetToIdle(user.id);
      return {
        responseText: 'Koi pichla action nahi mila jo theek kar sakun. Kya sahi karna hai?',
        wasSuccessful: false,
      };
    }

    const originalParsed = lastLog.parsed_json;
    const correctedValues = parsed.corrected_values || {};
    const originalIntent = lastLog.parsed_intent;

    // Apply correction based on original intent type
    let correctionApplied = false;

    if (originalIntent === 'inventory_add' && originalParsed?.items) {
      for (const item of originalParsed.items) {
        const correctedQty = correctedValues.quantity ?? item.quantity;
        // Undo original add, apply corrected value
        const delta = correctedQty - item.quantity;
        await db.upsertInventoryItem(user.id, item.item, delta, item.unit || 'packet');
      }
      correctionApplied = true;
    } else if ((originalIntent === 'sale_cash' || originalIntent === 'sale_udhaar') && originalParsed?.items) {
      for (const item of originalParsed.items) {
        const correctedQty = correctedValues.quantity ?? item.quantity;
        // Undo original deduction, re-deduct with corrected qty
        const undoDelta = item.quantity; // add back what was deducted
        const redoDelta = -correctedQty; // deduct correct amount
        await db.upsertInventoryItem(user.id, item.item, undoDelta + redoDelta, item.unit || 'packet');
      }
      correctionApplied = true;
    } else if (originalIntent === 'inventory_update' && originalParsed) {
      const itemName = originalParsed.items?.[0]?.item || originalParsed.item;
      const correctedQty = correctedValues.quantity ?? originalParsed.quantity;
      if (itemName && correctedQty != null) {
        await db.setInventoryQuantity(user.id, itemName, correctedQty);
        correctionApplied = true;
      }
    }

    // Log correction feedback
    await feedbackProcessor.processExplicitCorrection(
      user.id,
      lastLog.id,
      originalIntent,
      JSON.stringify(correctedValues)
    );

    const responseText = await claude.generateResponse(
      {
        action: 'correction',
        originalIntent,
        correctedValues,
        correctionApplied,
        storeContext: { shopName: storeContext.shopName },
      },
      storeContext
    );

    await stateManager.resetToIdle(user.id);
    return { responseText, wasSuccessful: correctionApplied };
  } catch (err) {
    logger.error('handleCorrection failed', { userId: user.id, error: err.message });
    await stateManager.resetToIdle(user.id);
    return { responseText: 'Correction mein kuch problem aayi. Dobara try karein.', wasSuccessful: false };
  }
}

module.exports = { handleCorrection };

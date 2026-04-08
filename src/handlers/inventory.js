'use strict';

const db = require('../services/database');
const claude = require('../services/claude');
const stateManager = require('../conversation/stateManager');
const logger = require('../utils/logger');

/**
 * Handle inventory_add intent.
 * parsed.items: [{ item, quantity, unit }]
 */
async function handleInventoryAdd(user, parsed, storeContext) {
  const results = [];
  const lowStockAlerts = [];

  for (const item of parsed.items) {
    const updated = await db.upsertInventoryItem(
      user.id,
      item.item,
      item.quantity,
      item.unit || 'packet'
    );
    results.push({ item: item.item, quantityAdded: item.quantity, newTotal: updated.quantity, unit: updated.unit });

    if (updated.quantity <= updated.low_stock_threshold) {
      lowStockAlerts.push({ item: item.item, quantity: updated.quantity });
    }
  }

  const responseText = await claude.generateResponse(
    { action: 'inventory_add', results, lowStockAlerts, storeContext: { shopName: storeContext.shopName } },
    storeContext
  );

  await stateManager.resetToIdle(user.id);
  return { responseText, lowStockAlerts, wasSuccessful: true };
}

/**
 * Handle inventory_check intent.
 */
async function handleInventoryCheck(user, parsed, storeContext) {
  const itemName = parsed.items?.[0]?.item || parsed.item;
  if (!itemName) {
    return { responseText: 'Kaunsa item check karna hai?', wasSuccessful: false };
  }

  const existing = await db.getInventoryItem(user.id, itemName);

  if (!existing) {
    // Item not in inventory — offer to add
    await stateManager.setClarifying(
      user.id,
      { type: 'awaiting_quantity_for_add', item: itemName, clarifying_question: `Kitni ${itemName} hai abhi?` },
      user.clarification_count || 0
    );
    return {
      responseText: `${itemName} abhi inventory mein nahi hai. Add kar dun? Kitni hai abhi?`,
      wasSuccessful: false,
    };
  }

  const responseText = await claude.generateResponse(
    { action: 'inventory_check', item: itemName, quantity: existing.quantity, unit: existing.unit, storeContext: { shopName: storeContext.shopName } },
    storeContext
  );

  await stateManager.resetToIdle(user.id);
  return { responseText, wasSuccessful: true };
}

/**
 * Handle inventory_update intent (set absolute quantity).
 */
async function handleInventoryUpdate(user, parsed, storeContext) {
  const item = parsed.items?.[0] || parsed;
  const itemName = item.item || parsed.item;
  const quantity = item.quantity ?? parsed.quantity;

  if (!itemName || quantity == null) {
    return { responseText: 'Item ka naam aur nayi quantity dono chahiye.', wasSuccessful: false };
  }

  const updated = await db.setInventoryQuantity(user.id, itemName, quantity);
  const lowStockAlerts = updated.quantity <= updated.low_stock_threshold
    ? [{ item: itemName, quantity: updated.quantity }]
    : [];

  const responseText = await claude.generateResponse(
    { action: 'inventory_update', item: itemName, newQuantity: quantity, unit: updated.unit, lowStockAlerts, storeContext: { shopName: storeContext.shopName } },
    storeContext
  );

  await stateManager.resetToIdle(user.id);
  return { responseText, lowStockAlerts, wasSuccessful: true };
}

module.exports = { handleInventoryAdd, handleInventoryCheck, handleInventoryUpdate };

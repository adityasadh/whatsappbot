'use strict';

const db = require('../services/database');
const claude = require('../services/claude');
const stateManager = require('../conversation/stateManager');
const logger = require('../utils/logger');

/**
 * Handle sale_cash and sale_udhaar intents.
 * parsed.items: [{ item, quantity, unit }]
 */
async function handleSale(user, parsed, storeContext) {
  const items = parsed.items || [];
  if (!items.length) {
    return { responseText: 'Kaunsa item bika? Naam batao.', wasSuccessful: false };
  }

  const saleType = parsed.sale_type || parsed.intent === 'sale_udhaar' ? 'udhaar' : 'cash';
  const customerName = parsed.customer_name || null;
  const totalAmount = parsed.total_amount || null;

  // INSERT transaction
  const transaction = await db.insertTransaction(user.id, {
    totalAmount,
    saleType,
    customerName,
    itemCount: items.length,
  });

  const saleResults = [];
  const lowStockAlerts = [];
  const negativeStockItems = [];

  for (const item of items) {
    // INSERT sale line
    await db.insertSale(user.id, transaction.id, {
      itemName: item.item,
      quantity: item.quantity,
      unit: item.unit || 'packet',
    });

    // Deduct from inventory
    const updated = await db.upsertInventoryItem(
      user.id,
      item.item,
      -item.quantity,
      item.unit || 'packet'
    );

    saleResults.push({
      item: item.item,
      quantity: item.quantity,
      unit: item.unit || 'packet',
      newStock: updated.quantity,
    });

    if (updated.quantity < 0) {
      negativeStockItems.push(item.item);
    } else if (updated.quantity <= updated.low_stock_threshold) {
      lowStockAlerts.push({ item: item.item, quantity: updated.quantity });
    }
  }

  // For udhaar sales, record in udhaar table only when amount is known
  let udhaarBalance = null;
  if (saleType === 'udhaar' && customerName && totalAmount) {
    await db.insertUdhaar(user.id, { customerName, amount: totalAmount, note: null });
    udhaarBalance = await db.getCustomerUdhaarBalance(user.id, customerName);
  }

  const responseText = await claude.generateResponse(
    {
      action: 'sale',
      saleType,
      items: saleResults,
      totalAmount,
      customerName,
      udhaarBalance,
      negativeStockItems,
      lowStockAlerts,
      storeContext: { shopName: storeContext.shopName },
    },
    storeContext
  );

  await stateManager.resetToIdle(user.id);
  return { responseText, lowStockAlerts, wasSuccessful: true };
}

/**
 * Handle sale_return intent.
 */
async function handleSaleReturn(user, parsed, storeContext) {
  const item = parsed.items?.[0] || parsed;
  const itemName = item.item;
  const quantity = item.quantity;

  if (!itemName || !quantity) {
    return { responseText: 'Kaunsa item wapas aaya aur kitna?', wasSuccessful: false };
  }

  // INSERT negative sale row (no transaction parent for returns — simple approach)
  await db.upsertInventoryItem(user.id, itemName, quantity, item.unit || 'packet');

  const responseText = await claude.generateResponse(
    { action: 'sale_return', item: itemName, quantity, storeContext: { shopName: storeContext.shopName } },
    storeContext
  );

  await stateManager.resetToIdle(user.id);
  return { responseText, wasSuccessful: true };
}

module.exports = { handleSale, handleSaleReturn };

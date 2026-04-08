'use strict';

const db = require('../services/database');
const claude = require('../services/claude');
const stateManager = require('../conversation/stateManager');

/**
 * Handle udhaar_add intent (credit given to customer without item sale).
 */
async function handleUdhaarAdd(user, parsed, storeContext) {
  const customerName = parsed.customer_name;
  const amount = parsed.amount;

  if (!customerName || !amount) {
    return { responseText: 'Customer ka naam aur amount dono chahiye.', wasSuccessful: false };
  }

  await db.insertUdhaar(user.id, { customerName, amount, note: null });
  const balance = await db.getCustomerUdhaarBalance(user.id, customerName);

  const responseText = await claude.generateResponse(
    { action: 'udhaar_add', customerName, amount, newBalance: balance, storeContext: { shopName: storeContext.shopName } },
    storeContext
  );

  await stateManager.resetToIdle(user.id);
  return { responseText, wasSuccessful: true };
}

/**
 * Handle udhaar_check intent.
 */
async function handleUdhaarCheck(user, parsed, storeContext) {
  const customerName = parsed.customer_name;
  if (!customerName) {
    return { responseText: 'Kis customer ka udhaar dekhna hai?', wasSuccessful: false };
  }

  const balance = await db.getCustomerUdhaarBalance(user.id, customerName);

  const responseText = await claude.generateResponse(
    { action: 'udhaar_check', customerName, balance, storeContext: { shopName: storeContext.shopName } },
    storeContext
  );

  await stateManager.resetToIdle(user.id);
  return { responseText, wasSuccessful: true };
}

/**
 * Handle udhaar_clear intent (customer paid back some or all).
 */
async function handleUdhaarClear(user, parsed, storeContext) {
  const customerName = parsed.customer_name;
  const amount = parsed.amount;

  if (!customerName || !amount) {
    return { responseText: 'Customer ka naam aur kitna diya — dono chahiye.', wasSuccessful: false };
  }

  // Insert negative entry = payment received
  await db.insertUdhaar(user.id, { customerName, amount: -amount, note: 'payment received' });
  const remaining = await db.getCustomerUdhaarBalance(user.id, customerName);

  const responseText = await claude.generateResponse(
    { action: 'udhaar_clear', customerName, amountPaid: amount, remainingBalance: remaining, storeContext: { shopName: storeContext.shopName } },
    storeContext
  );

  await stateManager.resetToIdle(user.id);
  return { responseText, wasSuccessful: true };
}

module.exports = { handleUdhaarAdd, handleUdhaarCheck, handleUdhaarClear };

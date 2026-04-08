'use strict';

const db = require('../services/database');
const claude = require('../services/claude');
const stateManager = require('../conversation/stateManager');

/**
 * Handle daily_summary intent.
 * Uses Sonnet for quality (handled inside claude.generateSummaryResponse).
 */
async function handleDailySummary(user, storeContext) {
  const [inventoryAdditions, salesSummary, newUdhaar, lowStockItems] = await Promise.all([
    db.getTodayInventoryAdditions(user.id),
    db.getTodaySalesSummary(user.id),
    db.getTodayNewUdhaar(user.id),
    db.getLowStockItemsForUser(user.id),
  ]);

  const today = new Date().toLocaleDateString('hi-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  const summaryData = {
    date: today,
    inventoryAdditions,
    cashTotal: salesSummary.cashTotal,
    udhaarTotal: salesSummary.udhaarTotal,
    total: salesSummary.total,
    salesList: salesSummary.sales,
    newUdhaar,
    lowStockItems,
    shopName: storeContext.shopName,
  };

  const responseText = await claude.generateSummaryResponse(summaryData);

  await stateManager.resetToIdle(user.id);
  return { responseText, wasSuccessful: true };
}

/**
 * Build the evening summary message for a user (called by the cron job).
 * Returns the formatted message string (does NOT send — caller sends).
 */
async function buildEveningSummary(user) {
  const [inventoryAdditions, salesSummary, newUdhaar, lowStockItems] = await Promise.all([
    db.getTodayInventoryAdditions(user.id),
    db.getTodaySalesSummary(user.id),
    db.getTodayNewUdhaar(user.id),
    db.getLowStockItemsForUser(user.id),
  ]);

  const today = new Date().toLocaleDateString('hi-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'long',
  });

  const invLines = inventoryAdditions.length
    ? inventoryAdditions.map(i => `  • ${i.item_name}: ${i.quantity} ${i.unit}`).join('\n')
    : '  Kuch nahi aaya aaj';

  const salesLines = salesSummary.sales.length
    ? [...new Map(salesSummary.sales.map(s => [s.item_name, s])).values()]
        .map(s => `  • ${s.item_name}: ${s.quantity} ${s.unit}`)
        .join('\n')
    : '  Koi bikri nahi';

  const udhaarLines = newUdhaar.length
    ? newUdhaar.map(u => `  • ${u.customer_name}: ₹${u.amount}`).join('\n')
    : '  Koi naya udhaar nahi';

  const lowStockLines = lowStockItems.length
    ? lowStockItems.map(i => `  • ${i.item_name}: sirf ${i.quantity} bache`).join('\n')
    : '  Sab theek hai';

  return `Aaj ka hisaab 📊 (${today}):

📦 Stock aaya:
${invLines}

💰 Bikri:
  • Cash: ₹${salesSummary.cashTotal}
  • Udhaar: ₹${salesSummary.udhaarTotal}
  • Total: ₹${salesSummary.total}

📉 Kya bika:
${salesLines}

💳 Naya udhaar:
${udhaarLines}

⚠️ Kam stock:
${lowStockLines}

Kuch galat dikh raha hai? Woh line reply karein ya ❌ react karein — main theek kar dunga.`;
}

module.exports = { handleDailySummary, buildEveningSummary };

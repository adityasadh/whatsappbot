'use strict';

const axios = require('axios');
const logger = require('../utils/logger');

const BASE_URL = 'https://graph.facebook.com/v18.0';

function headers() {
  return { Authorization: `Bearer ${process.env.META_WHATSAPP_TOKEN}` };
}

/**
 * Send a plain text message.
 */
async function sendText(to, body) {
  try {
    await axios.post(
      `${BASE_URL}/${process.env.META_PHONE_NUMBER_ID}/messages`,
      {
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body },
      },
      { headers: headers() }
    );
  } catch (err) {
    logger.error('sendText failed', { to, error: err.message });
    throw err;
  }
}

/**
 * Send a button message (2–3 buttons).
 * buttons: [{ id: string, title: string }]
 */
async function sendButtons(to, bodyText, buttons, headerText = null) {
  const payload = {
    messaging_product: 'whatsapp',
    to,
    type: 'interactive',
    interactive: {
      type: 'button',
      body: { text: bodyText },
      action: {
        buttons: buttons.map(b => ({
          type: 'reply',
          reply: { id: b.id, title: b.title },
        })),
      },
    },
  };
  if (headerText) {
    payload.interactive.header = { type: 'text', text: headerText };
  }
  try {
    await axios.post(
      `${BASE_URL}/${process.env.META_PHONE_NUMBER_ID}/messages`,
      payload,
      { headers: headers() }
    );
  } catch (err) {
    logger.error('sendButtons failed', { to, error: err.message });
    throw err;
  }
}

/**
 * Send a list message for disambiguation.
 * sections: [{ title?: string, rows: [{ id, title, description? }] }]
 */
async function sendList(to, bodyText, buttonLabel, sections, headerText = null) {
  const payload = {
    messaging_product: 'whatsapp',
    to,
    type: 'interactive',
    interactive: {
      type: 'list',
      body: { text: bodyText },
      action: { button: buttonLabel, sections },
    },
  };
  if (headerText) {
    payload.interactive.header = { type: 'text', text: headerText };
  }
  try {
    await axios.post(
      `${BASE_URL}/${process.env.META_PHONE_NUMBER_ID}/messages`,
      payload,
      { headers: headers() }
    );
  } catch (err) {
    logger.error('sendList failed', { to, error: err.message });
    throw err;
  }
}

/**
 * Get the download URL for a media item from Meta.
 */
async function getMediaUrl(mediaId) {
  const { data } = await axios.get(`${BASE_URL}/${mediaId}`, { headers: headers() });
  return data.url;
}

/**
 * Download audio bytes from a Meta media URL. Returns a Buffer.
 */
async function downloadMedia(mediaUrl) {
  const { data } = await axios.get(mediaUrl, {
    headers: headers(),
    responseType: 'arraybuffer',
  });
  return Buffer.from(data);
}

module.exports = { sendText, sendButtons, sendList, getMediaUrl, downloadMedia };

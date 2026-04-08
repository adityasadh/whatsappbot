'use strict';

const axios = require('axios');
const FormData = require('form-data');
const logger = require('../utils/logger');

/**
 * Transcribe an MP3 buffer using Sarvam AI speech-to-text.
 * Returns the transcript string.
 */
async function transcribeAudio(mp3Buffer) {
  const form = new FormData();
  form.append('file', mp3Buffer, { filename: 'audio.mp3', contentType: 'audio/mpeg' });
  form.append('model', 'saarika:v2.5');
  form.append('language_code', 'hi-IN');
  form.append('with_timestamps', 'false');
  form.append('mode', 'codemix');

  const { data } = await axios.post('https://api.sarvam.ai/speech-to-text', form, {
    headers: {
      'api-subscription-key': process.env.SARVAM_API_KEY,
      ...form.getHeaders(),
    },
  });

  if (!data.transcript) {
    logger.warn('Sarvam returned no transcript', { data });
    throw new Error('Empty transcript from Sarvam');
  }

  return data.transcript;
}

module.exports = { transcribeAudio };

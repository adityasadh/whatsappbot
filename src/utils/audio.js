'use strict';

const ffmpeg = require('fluent-ffmpeg');
const { Readable } = require('stream');
const logger = require('./logger');

/**
 * Convert an OGG/OPUS buffer to an MP3 buffer using ffmpeg.
 * Returns a Buffer with MP3 data.
 */
function convertOggToMp3(oggBuffer) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const inputStream = Readable.from(oggBuffer);

    ffmpeg(inputStream)
      .inputFormat('ogg')
      .audioCodec('libmp3lame')
      .format('mp3')
      .on('error', (err) => {
        logger.error('ffmpeg conversion failed', { error: err.message });
        reject(err);
      })
      .pipe()
      .on('data', (chunk) => chunks.push(chunk))
      .on('end', () => resolve(Buffer.concat(chunks)))
      .on('error', reject);
  });
}

module.exports = { convertOggToMp3 };

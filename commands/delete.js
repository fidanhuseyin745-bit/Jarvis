'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

module.exports = {
  name: 'dosya sil',
  aliases: ['sil'],

  async execute(input) {

    const file = input
      .replace(/^dosya sil/i, '')
      .replace(/^sil/i, '')
      .trim();

    if (!file) {
      return 'Silinecek dosyayı yaz.';
    }

    const target = path.join(os.homedir(), file);

    if (!fs.existsSync(target)) {
      return 'Dosya bulunamadı.';
    }

    fs.unlinkSync(target);

    return 'Dosya silindi.';
  }
};

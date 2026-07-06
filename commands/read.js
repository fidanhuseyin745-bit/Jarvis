'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

module.exports = {
  name: 'dosyayı oku',
  aliases: ['dosyayi oku'],

  async execute(input) {

    const file = input
      .replace(/^dosyayı oku/i, '')
      .replace(/^dosyayi oku/i, '')
      .trim();

    if (!file) {
      return 'Okunacak dosyanın adını yaz.';
    }

    const target = path.join(os.homedir(), file);

    if (!fs.existsSync(target)) {
      return 'Dosya bulunamadı.';
    }

    const content = fs.readFileSync(target, 'utf8');

    if (!content.trim()) {
      return 'Dosya boş.';
    }

    return content;
  }
};

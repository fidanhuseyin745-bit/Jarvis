'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

module.exports = {
  name: 'klasör oluştur',
  aliases: ['klasor olustur'],

  async execute(input) {

    const folder = input
      .replace(/^klasör oluştur/i, '')
      .replace(/^klasor olustur/i, '')
      .trim();

    if (!folder) {
      return 'Oluşturulacak klasörün adını yaz.';
    }

    const target = path.join(os.homedir(), folder);

    if (fs.existsSync(target)) {
      return 'Bu klasör zaten var.';
    }

    fs.mkdirSync(target, { recursive: true });

    return `Klasör oluşturuldu:\n${target}`;
  }
};

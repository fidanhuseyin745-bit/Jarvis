'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

module.exports = {
  name: 'dosya oluştur',
  aliases: ['dosya olustur'],

  async execute(input) {

    const file = input
      .replace(/^dosya oluştur/i, '')
      .replace(/^dosya olustur/i, '')
      .trim();

    if (!file) {
      return 'Oluşturulacak dosyanın adını yaz.';
    }

    const target = path.join(os.homedir(), file);

    if (fs.existsSync(target)) {
      return 'Bu dosya zaten var.';
    }

    fs.mkdirSync(path.dirname(target), {
      recursive: true
    });

    fs.writeFileSync(target, '');

    return `Dosya oluşturuldu:\n${target}`;
  }
};

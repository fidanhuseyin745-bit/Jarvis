'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

module.exports = {
  name: 'taşı',
  aliases: ['tası', 'tasi'],

  async execute(input) {

    const args = input.replace(/^taşı/i, '').trim().split(' ');

    if (args.length < 2) {
      return 'Kullanım: taşı kaynak hedef';
    }

    const source = path.join(os.homedir(), args[0]);
    const target = path.join(os.homedir(), args[1]);

    if (!fs.existsSync(source)) {
      return 'Kaynak dosya bulunamadı.';
    }

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.renameSync(source, target);

    return 'Dosya taşındı.';
  }
};

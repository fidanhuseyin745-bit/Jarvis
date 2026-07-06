'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

module.exports = {
  name: 'kopyala',

  async execute(input) {

    const args = input.replace(/^kopyala/i, '').trim().split(' ');

    if (args.length < 2) {
      return 'Kullanım: kopyala kaynak hedef';
    }

    const source = path.join(os.homedir(), args[0]);
    const target = path.join(os.homedir(), args[1]);

    if (!fs.existsSync(source)) {
      return 'Kaynak dosya bulunamadı.';
    }

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);

    return 'Dosya kopyalandı.';
  }
};

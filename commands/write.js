'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

module.exports = {
  name: 'dosyaya yaz',
  aliases: ['dosyaya ekle'],

  async execute(input) {

    const text = input.replace(/^dosyaya yaz/i, '').trim();

    const firstSpace = text.indexOf(' ');

    if (firstSpace === -1) {
      return 'Kullanım: dosyaya yaz dosya.txt Merhaba';
    }

    const file = text.substring(0, firstSpace);
    const content = text.substring(firstSpace + 1);

    const target = path.join(os.homedir(), file);

    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');

    return 'Yazıldı.';
  }
};

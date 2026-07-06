'use strict';

const { exec } = require('child_process');

module.exports = {
  name: 'çalıştır',

  async execute(input) {

    const cmd = input.replace(/^çalıştır/i, '').trim();

    if (!cmd)
      return 'Çalıştırılacak komutu yaz.';

    return await new Promise((resolve) => {

      exec(cmd, { maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {

        if (err)
          return resolve(stderr || err.message);

        resolve(stdout || 'Komut tamamlandı.');
      });

    });

  }
};

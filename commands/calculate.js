'use strict';

module.exports = {
  name: 'hesapla',
  aliases: ['calc'],

  async execute(input) {

    const expr = input
      .replace(/^hesapla/i, '')
      .replace(/^calc/i, '')
      .trim();

    if (!expr) {
      return 'Bir işlem yazmalısın.';
    }

    try {

      const result = Function(
        '"use strict"; return (' + expr + ')'
      )();

      return `${expr} = ${result}`;

    } catch {

      return 'Geçersiz matematik işlemi.';

    }

  }

};

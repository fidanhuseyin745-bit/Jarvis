'use strict';

module.exports = {
  name: 'kod yaz',

  async execute(input, assistant) {

    const prompt = input.replace(/^kod yaz/i, '').trim();

    if (!prompt)
      return 'Ne yazmamı istediğini belirt.';

    const ai = assistant.core.getModule('ai');

    const result = await ai.chat('developer', `
Sen profesyonel bir yazılım geliştiricisin.
Sadece kod üret.
Açıklama yapma.

${prompt}
`);

    return result;
  }
};

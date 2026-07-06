'use strict';

module.exports = {
  name: 'görev',

  async execute(input, assistant) {

    const task = input.replace(/^görev/i, '').trim();

    if (!task) {
      return 'Görev belirt.';
    }

    const ai = assistant.core.getModule('ai');

    const prompt = `
Sen Jarvis AI Agentsin.

Görevi küçük adımlara böl.

Her adımı numaralandır.

Görev:
${task}
`;

    return await ai.chat('planner', prompt);

  }

};

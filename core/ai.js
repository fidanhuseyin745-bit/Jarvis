'use strict';

const { EventEmitter } = require('events');

class AIManager extends EventEmitter {
  constructor(core) {
    super();

    this.core = core;
    this.name = 'ai';

    this.providers = new Map();
    this.sessions = new Map();

    this.memory = null;
    this.search = null;
    this.logger = console;
    this.config = null;
  }

  registerProvider(provider) {
    if (!provider || !provider.name) {
      throw new Error('Invalid provider.');
    }

    this.providers.set(provider.name, provider);
  }

  getProvider(name) {
    const provider = this.providers.get(name);

    if (!provider) {
      throw new Error(`Provider '${name}' not found.`);
    }

    return provider;
  }

  async _getSession(sessionId) {

    if (this.sessions.has(sessionId)) {
      return this.sessions.get(sessionId);
    }

    const session = {
      id: sessionId,
      messages: [],

      addMessage(role, content) {
        this.messages.push({
          role,
          content,
          timestamp: Date.now()
        });
      },

      getHistory() {
        return this.messages;
      }
    };

    this.sessions.set(sessionId, session);

    return session;
  }

  async chat(sessionId, prompt) {
    const lower = prompt.toLowerCase();

    // Ad kaydet
    if (lower.startsWith('benim adım ')) {

      const name = prompt.substring(11).trim();

      await this.memory.save('profile', {
        value: name
      });

      return `Memnun oldum ${name}.`;
    }

    // Ad sor
    if (
      lower === 'adım ne' ||
      lower === 'benim adım ne'
    ) {

      const data = await this.memory.load('profile');

      if (data?.value) {
        return `Adın ${data.value}.`;
      }

      return 'Henüz adını söylemedin.';
    }

    // Takım kaydet
    const teams = [
      'galatasaray',
      'fenerbahçe',
      'fenerbahce',
      'beşiktaş',
      'besiktas',
      'trabzonspor'
    ];

    for (const team of teams) {

      if (lower.includes(team)) {

        await this.memory.save('team', {
          value: team
        });

        return `${team} takımını tuttuğunu hafızama kaydettim.`;
      }
    }

    // Takım sor
    if (
      lower === 'ben hangi takımı tutuyorum' ||
      lower === 'hangi takımı tutuyorum'
    ) {

      const data = await this.memory.load('team');

      if (data?.value) {
        return `Sen ${data.value} takımını tutuyorsun.`;
      }

      return 'Henüz hangi takımı tuttuğunu söylemedin.';
    }

    const provider = this.getProvider('ollama');

    const session = await this._getSession(sessionId);

    session.addMessage('user', prompt);

    const result = await provider.generate(
      session.getHistory()
    );

    session.addMessage('assistant', result.text);

    return result.text;
  }

  async initialize(core) {
    this.core = core;

    this.memory = core?.getModule('memory') || null;
    this.search = core?.getModule('search') || null;
    this.logger = core?.getModule('logger') || console;
    this.config = core?.getModule('config') || null;

    const OllamaProvider = require('../providers/ollama');

    this.registerProvider(new OllamaProvider());

    this.logger.info?.('[AIManager] Initialized.');

    return true;
  }
}

module.exports = new AIManager(null);

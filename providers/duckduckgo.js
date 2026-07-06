'use strict';

const { BaseSearchProvider } = require('../core/baseSearchProvider');

class DuckDuckGoProvider extends BaseSearchProvider {
  constructor() {
    super('duckduckgo');
  }

  async search(query, options = {}) {
    const url =
      `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;

    const json = await this._request(url, {
      ...options,
      headers: {
        'User-Agent': 'Jarvis/1.0'
      }
    });

    const results = [];

    if (json.AbstractText) {
      results.push(
        this.formatResult(
          json.Heading,
          json.AbstractText,
          json.AbstractURL
        )
      );
    }

    if (Array.isArray(json.RelatedTopics)) {
      for (const item of json.RelatedTopics) {
        if (!item.Text || !item.FirstURL) continue;

        results.push(
          this.formatResult(
            item.Text,
            item.Text,
            item.FirstURL
          )
        );

        if (results.length >= 10) break;
      }
    }

    return results;
  }
}

module.exports = DuckDuckGoProvider;

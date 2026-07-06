'use strict';

class SearchModule {
  constructor() {
    this.name = 'search';
  }

  async search(query) {
    const url =
      'https://api.duckduckgo.com/?q=' +
      encodeURIComponent(query) +
      '&format=json&no_html=1&skip_disambig=1';

    const response = await fetch(url);
    const data = await response.json();

    if (data.AbstractText) {
      return data.AbstractText;
    }

    if (data.RelatedTopics?.length) {
      return data.RelatedTopics[0].Text || "Sonuç bulunamadı.";
    }

    return "Sonuç bulunamadı.";
  }
}

module.exports = SearchModule;

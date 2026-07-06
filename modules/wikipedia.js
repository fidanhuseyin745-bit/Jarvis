'use strict';

class Wikipedia {
  constructor() {
    this.name = 'wikipedia';
  }

  async search(query) {
    const url =
      'https://tr.wikipedia.org/api/rest_v1/page/summary/' +
      encodeURIComponent(query);

    const res = await fetch(url);

    if (!res.ok) {
      return null;
    }

    const data = await res.json();

    return {
      title: data.title,
      summary: data.extract
    };
  }
}

module.exports = Wikipedia;

'use strict';

const Wikipedia = require('../modules/wikipedia');
const Search = require('../modules/search');

module.exports = {
  name: 'ara',
  aliases: ['search'],

  async execute(input) {

    const query = input.replace(/^ara/i, '').trim();

    if (!query) {
      return 'Ne aramak istediğini yaz.';
    }

    const wiki = new Wikipedia();

    const result = await wiki.search(query);

    if (result) {
      return `${result.title}\n\n${result.summary}`;
    }

    const search = new Search();

    return await search.search(query);
  }
};

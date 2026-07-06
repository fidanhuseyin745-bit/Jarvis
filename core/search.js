/**
 * @fileoverview Arama Yöneticisi ve Önbellek Sistemi (Search Manager & Cache)
 */

const { BaseSearchProvider } = require('./baseSearchProvider');
const DuckDuckGoProvider = require('../providers/duckduckgo');

/**
 * Basit ve performanslı, TTL (Time To Live) tabanlı RAM içi önbellek.
 */
class SearchCache {
  constructor() {
    this.store = new Map();
  }

  set(key, value, ttlMs = 60000) {
    const expiresAt = Date.now() + ttlMs;
    this.store.set(key, { value, expiresAt });
  }

  get(key) {
    const item = this.store.get(key);
    if (!item) return null;

    if (Date.now() > item.expiresAt) {
      this.store.delete(key);
      return null;
    }

    return item.value;
  }

  clear() {
    this.store.clear();
  }
}

class SearchManager {
  constructor() {
    this.providers = new Map();
    this.cache = new SearchCache();

    this.registerProvider(new DuckDuckGoProvider());
  }

  registerProvider(provider) {
    if (!(provider instanceof BaseSearchProvider)) {
      throw new TypeError('Provider must be an instance of BaseSearchProvider.');
    }

    this.providers.set(provider.name, provider);
    console.log(`[SearchManager] Provider registered: ${provider.name}`);
  }

  async executeSearch(providerName, query, options = {}) {
    const provider = this.providers.get(providerName);

    if (!provider) {
      throw new Error(`[SearchManager] Provider '${providerName}' not found.`);
    }

    const {
      cacheTtl = 300000,
      skipCache = false,
      ...providerOptions
    } = options;

    const cacheKey = `${providerName}:${query.toLowerCase().trim()}`;

    if (!skipCache) {
      const cached = this.cache.get(cacheKey);
      if (cached) return cached;
    }

    const results = await provider.search(query, providerOptions);

    if (!skipCache && results?.length) {
      this.cache.set(cacheKey, results, cacheTtl);
    }

    return results;
  }

  getAvailableProviders() {
    return [...this.providers.keys()];
  }
}

module.exports = { SearchManager, SearchCache };

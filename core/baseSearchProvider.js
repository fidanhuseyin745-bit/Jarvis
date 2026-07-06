'use strict';

/**
 * Temel Arama Sağlayıcısı
 * Tüm arama sağlayıcıları bu sınıftan türetilir.
 */
class BaseSearchProvider {
  constructor(name) {
    if (!name) {
      throw new Error('Provider name is required.');
    }

    this.name = name;
  }

  /**
   * Alt sınıflar tarafından ezilmelidir.
   */
  async search(query, options = {}) {
    throw new Error(
      `search() method is not implemented in provider: ${this.name}`
    );
  }

  /**
   * Ortak sonuç formatı.
   */
  formatResult(title, snippet, url, metadata = {}) {
    return {
      title: title || '',
      snippet: snippet || '',
      url: url || '',
      provider: this.name,
      metadata
    };
  }

  /**
   * Retry ve timeout destekli HTTP isteği.
   */
  async _request(url, options = {}) {
    const {
      timeoutMs = 5000,
      retries = 2,
      signal,
      ...fetchOptions
    } = options;

    let attempt = 0;
    let lastError;

    while (attempt <= retries) {
      try {
        const timeoutSignal = AbortSignal.timeout(timeoutMs);
        const combinedSignal = signal
          ? AbortSignal.any([signal, timeoutSignal])
          : timeoutSignal;

        const response = await fetch(url, {
          ...fetchOptions,
          signal: combinedSignal
        });

        if (!response.ok) {
          throw new Error(
            `HTTP ${response.status}: ${response.statusText}`
          );
        }

        return await response.json();

      } catch (err) {
        lastError = err;
        attempt++;

        if (
          err.name === 'AbortError' ||
          err.name === 'TimeoutError'
        ) {
          throw err;
        }

        if (attempt > retries) {
          break;
        }

        await new Promise(resolve =>
          setTimeout(resolve, attempt * 1000)
        );
      }
    }

    throw new Error(
      `[${this.name}] ${lastError.message}`
    );
  }
}

module.exports = { BaseSearchProvider };

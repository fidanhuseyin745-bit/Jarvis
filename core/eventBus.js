'use strict';

// core/eventBus.js
// Responsibility: Central publish/subscribe event bus for Jarvis modules.
//
// Features:
//   - Built on Node's built-in EventEmitter (no external packages)
//   - on / once / off with unsubscribe functions returned from on()/once()
//   - Wildcard support: '*' matches every event, 'ns.*' matches any event
//     whose name starts with 'ns.' (e.g. 'user.*' matches 'user.created')
//   - Event history: bounded ring buffer of the last N emitted events
//   - Middleware pipeline: functions that can inspect/transform payloads or
//     cancel an event before listeners run (sync and async variants)
//   - emit() for synchronous fire-and-forget, emitAsync() to await every
//     middleware and every (possibly async) listener
//   - waitFor() promise-based helper for "wait until this event happens"
//   - Listener/middleware errors never throw out of emit(); they are
//     collected, reported through the internal 'bus:error' event, and
//     returned to the caller
//   - Exposed as a factory (createEventBus) for isolated instances/testing,
//     plus a ready-to-use default singleton
//   - Plain-object, consistently-shaped return values/typedefs so the API
//     translates cleanly to TypeScript later

const { EventEmitter } = require('events');

const WILDCARD = '*';
const DEFAULT_HISTORY_LIMIT = 200;
const INTERNAL_ERROR_EVENT = 'bus:error';

// ---------------------------------------------------------------------------
// Typedefs (kept as JSDoc so this file stays plain JS but documents the
// shape TypeScript consumers/migrators can rely on)
// ---------------------------------------------------------------------------

/**
 * @typedef {object} EventMeta
 * @property {string} eventName The concrete event name that was emitted.
 * @property {number} timestamp Epoch ms when the event was emitted.
 */

/**
 * @typedef {object} EventContext
 * @property {string} eventName
 * @property {*} payload
 * @property {number} timestamp
 * @property {boolean} cancelled
 */

/**
 * @callback ListenerFn
 * @param {*} payload
 * @param {EventMeta} meta
 * @returns {*|Promise<*>}
 */

/**
 * @callback MiddlewareFn
 * @param {EventContext} context Mutable; set context.payload to transform,
 *   or return `false` (or set context.cancelled = true) to stop the event
 *   from reaching any listener.
 * @returns {*|Promise<*>|false|Promise<false>}
 */

/**
 * @typedef {object} EmitResult
 * @property {boolean} cancelled True if a middleware cancelled the event.
 * @property {number} listenerCount Listeners that were invoked.
 * @property {Error[]} errors Errors thrown/rejected by listeners.
 */

/**
 * @typedef {object} HistoryEntry
 * @property {number} id
 * @property {string} eventName
 * @property {*} payload
 * @property {number} timestamp
 * @property {boolean} cancelled
 */

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

/**
 * @param {string} pattern A listener's registered pattern ('*', 'ns.*', or an exact name).
 * @param {string} eventName The concrete event name being emitted.
 * @returns {boolean}
 */
function matchesPattern(pattern, eventName) {
  if (pattern === WILDCARD) return true;
  if (pattern === eventName) return true;
  if (pattern.endsWith('.*')) {
    const prefix = pattern.slice(0, -1); // keep the trailing '.'
    return eventName.startsWith(prefix);
  }
  return false;
}

/**
 * @param {string} eventName
 * @throws {TypeError}
 */
function validateEventName(eventName) {
  if (typeof eventName !== 'string' || eventName.length === 0) {
    throw new TypeError('Olay adı (eventName) boş olmayan bir string olmalı.');
  }
}

/**
 * @param {Function} handler
 * @throws {TypeError}
 */
function validateHandler(handler) {
  if (typeof handler !== 'function') {
    throw new TypeError('Dinleyici (handler) bir fonksiyon olmalı.');
  }
}

// ---------------------------------------------------------------------------
// EventBus factory
// ---------------------------------------------------------------------------

/**
 * Creates an independent event bus instance. The default export of this
 * module is one such instance; tests or subsystems that need isolation can
 * create their own via createEventBus().
 *
 * @param {object} [options]
 * @param {number} [options.historyLimit] Max number of history entries kept.
 * @returns {object} The event bus API.
 */
function createEventBus(options = {}) {
  const historyLimit = Number.isFinite(options.historyLimit) && options.historyLimit >= 0
    ? options.historyLimit
    : DEFAULT_HISTORY_LIMIT;

  /** Internal Node emitter, used only to surface uncaught bus errors. */
  const internalErrorEmitter = new EventEmitter();

  /** @type {Map<string, Array<{id: number, pattern: string, once: boolean, originalHandler: Function, invoke: ListenerFn}>>} */
  const listenersByPattern = new Map();

  /** @type {MiddlewareFn[]} */
  const middlewares = [];

  /** @type {HistoryEntry[]} */
  const history = [];

  let nextListenerId = 1;
  let nextHistoryId = 1;

  // -- listener registry -------------------------------------------------

  /**
   * @param {string} pattern
   * @param {Function} originalHandler
   * @param {boolean} once
   * @returns {() => void} Unsubscribe function.
   */
  function addListener(pattern, originalHandler, once) {
    validateEventName(pattern);
    validateHandler(originalHandler);

    const entry = {
      id: nextListenerId++,
      pattern,
      once,
      originalHandler,
      invoke: (payload, meta) => originalHandler(payload, meta),
    };

    if (!listenersByPattern.has(pattern)) {
      listenersByPattern.set(pattern, []);
    }
    listenersByPattern.get(pattern).push(entry);

    return () => removeListenerById(pattern, entry.id);
  }

  function removeListenerById(pattern, id) {
    const bucket = listenersByPattern.get(pattern);
    if (!bucket) return;
    const index = bucket.findIndex((entry) => entry.id === id);
    if (index !== -1) bucket.splice(index, 1);
    if (bucket.length === 0) listenersByPattern.delete(pattern);
  }

  /**
   * Registers a listener for `pattern` (exact name, 'ns.*', or '*').
   * @param {string} pattern
   * @param {ListenerFn} handler
   * @returns {() => void} Call to unsubscribe.
   */
  function on(pattern, handler) {
    return addListener(pattern, handler, false);
  }

  /**
   * Registers a listener that automatically unsubscribes after its first
   * matching invocation.
   * @param {string} pattern
   * @param {ListenerFn} handler
   * @returns {() => void} Call to unsubscribe before it fires.
   */
  function once(pattern, handler) {
    return addListener(pattern, handler, true);
  }

  /**
   * Removes a previously registered listener by reference. Prefer using the
   * unsubscribe function returned by on()/once() when possible.
   * @param {string} pattern
   * @param {Function} handler
   */
  function off(pattern, handler) {
    const bucket = listenersByPattern.get(pattern);
    if (!bucket) return;
    for (let i = bucket.length - 1; i >= 0; i--) {
      if (bucket[i].originalHandler === handler) bucket.splice(i, 1);
    }
    if (bucket.length === 0) listenersByPattern.delete(pattern);
  }

  /** @param {ListenerFn} handler */
  function onAny(handler) {
    return on(WILDCARD, handler);
  }

  /** @param {Function} handler */
  function offAny(handler) {
    off(WILDCARD, handler);
  }

  /**
   * Collects every listener entry whose pattern matches `eventName`, and
   * removes any 'once' entries from the registry as it collects them.
   * @param {string} eventName
   * @returns {Array<{invoke: ListenerFn}>}
   */
  function collectListeners(eventName) {
    const matched = [];
    for (const [pattern, bucket] of listenersByPattern) {
      if (!matchesPattern(pattern, eventName)) continue;
      for (const entry of bucket) matched.push(entry);
    }
    for (const entry of matched) {
      if (entry.once) removeListenerById(entry.pattern, entry.id);
    }
    return matched;
  }

  function removeAllListeners(pattern) {
    if (pattern === undefined) {
      listenersByPattern.clear();
      return;
    }
    listenersByPattern.delete(pattern);
  }

  function listenerCount(eventName) {
    if (eventName === undefined) {
      let total = 0;
      for (const bucket of listenersByPattern.values()) total += bucket.length;
      return total;
    }
    let count = 0;
    for (const [pattern, bucket] of listenersByPattern) {
      if (matchesPattern(pattern, eventName)) count += bucket.length;
    }
    return count;
  }

  function eventNames() {
    return Array.from(listenersByPattern.keys());
  }

  // -- middleware pipeline -------------------------------------------------

  /**
   * Registers a middleware. Middlewares run in registration order, before
   * any listener sees the event, and can mutate context.payload or cancel
   * the event entirely (return false / set context.cancelled = true).
   * @param {MiddlewareFn} middlewareFn
   * @returns {() => void} Call to remove this middleware.
   */
  function use(middlewareFn) {
    if (typeof middlewareFn !== 'function') {
      throw new TypeError('Middleware bir fonksiyon olmalı.');
    }
    middlewares.push(middlewareFn);
    return () => {
      const index = middlewares.indexOf(middlewareFn);
      if (index !== -1) middlewares.splice(index, 1);
    };
  }

  function clearMiddlewares() {
    middlewares.length = 0;
  }

  /** @param {EventContext} context */
  function runMiddlewaresSync(context) {
    for (const middlewareFn of middlewares) {
      const result = middlewareFn(context);
      if (result && typeof result.then === 'function') {
        reportError(context.eventName, new Error(
          `Middleware "${context.eventName}" olayı için Promise döndürdü ama emit() senkron çalışıyor; emitAsync() kullanın.`
        ));
      }
      if (result === false || context.cancelled) {
        context.cancelled = true;
        break;
      }
    }
  }

  /** @param {EventContext} context */
  async function runMiddlewaresAsync(context) {
    for (const middlewareFn of middlewares) {
      const result = await middlewareFn(context);
      if (result === false || context.cancelled) {
        context.cancelled = true;
        break;
      }
    }
  }

  // -- history ---------------------------------------------------------

  /** @param {EventContext} context */
  function recordHistory(context) {
    if (historyLimit === 0) return;
    history.push({
      id: nextHistoryId++,
      eventName: context.eventName,
      payload: context.payload,
      timestamp: context.timestamp,
      cancelled: context.cancelled,
    });
    if (history.length > historyLimit) history.shift();
  }

  /**
   * @param {object} [filter]
   * @param {string} [filter.eventName] Only entries matching this exact name/pattern.
   * @param {number} [filter.since] Only entries with timestamp >= since.
   * @param {number} [filter.limit] Return at most this many (most recent first).
   * @returns {HistoryEntry[]}
   */
  function getHistory(filter = {}) {
    let entries = history;
    if (filter.eventName !== undefined) {
      entries = entries.filter((entry) => matchesPattern(filter.eventName, entry.eventName));
    }
    if (filter.since !== undefined) {
      entries = entries.filter((entry) => entry.timestamp >= filter.since);
    }
    entries = entries.slice().reverse(); // most recent first
    if (filter.limit !== undefined) {
      entries = entries.slice(0, filter.limit);
    }
    return entries.map((entry) => ({ ...entry }));
  }

  function clearHistory() {
    history.length = 0;
  }

  // -- error reporting ---------------------------------------------------

  /**
   * @param {string} eventName
   * @param {Error} error
   */
  function reportError(eventName, error) {
    internalErrorEmitter.emit(INTERNAL_ERROR_EVENT, { eventName, error });
    // Also surface it to bus subscribers listening for 'bus:error', without
    // re-entering the middleware/history pipeline.
    const matched = collectListeners(INTERNAL_ERROR_EVENT);
    for (const entry of matched) {
      try {
        entry.invoke({ eventName, error }, { eventName: INTERNAL_ERROR_EVENT, timestamp: Date.now() });
      } catch {
        // Deliberately swallow: an error handler throwing must not recurse.
      }
    }
  }

  /**
   * Subscribes to bus-internal errors (listener exceptions, rejected async
   * listeners, misuse of async middleware inside emit()).
   * @param {(info: {eventName: string, error: Error}) => void} handler
   * @returns {() => void} Unsubscribe function.
   */
  function onError(handler) {
    validateHandler(handler);
    internalErrorEmitter.on(INTERNAL_ERROR_EVENT, handler);
    return () => internalErrorEmitter.off(INTERNAL_ERROR_EVENT, handler);
  }

  // -- emit ---------------------------------------------------------------

  /**
   * @param {string} eventName
   * @param {*} payload
   * @returns {EventContext}
   */
  function createContext(eventName, payload) {
    return { eventName, payload, timestamp: Date.now(), cancelled: false };
  }

  /** @param {EventContext} context @returns {EventMeta} */
  function buildMeta(context) {
    return { eventName: context.eventName, timestamp: context.timestamp };
  }

  /**
   * Synchronous emit: runs middleware synchronously (async middleware is
   * reported as an error and skipped), then invokes matching listeners.
   * Listener exceptions are caught and reported via 'bus:error' rather than
   * thrown, so one bad listener can never break others. Listeners that
   * return a Promise are not awaited here — use emitAsync() for that.
   *
   * @param {string} eventName
   * @param {*} [payload]
   * @returns {EmitResult}
   */
  function emit(eventName, payload) {
    validateEventName(eventName);
    const context = createContext(eventName, payload);

    runMiddlewaresSync(context);
    recordHistory(context);

    if (context.cancelled) {
      return { cancelled: true, listenerCount: 0, errors: [] };
    }

    const matched = collectListeners(eventName);
    const meta = buildMeta(context);
    const errors = [];

    for (const entry of matched) {
      try {
        const result = entry.invoke(context.payload, meta);
        if (result && typeof result.then === 'function') {
          result.catch((err) => {
            errors.push(err);
            reportError(eventName, err);
          });
        }
      } catch (err) {
        errors.push(err);
        reportError(eventName, err);
      }
    }

    return { cancelled: false, listenerCount: matched.length, errors };
  }

  /**
   * Async emit: awaits async middleware in order, then invokes every
   * matching listener and awaits all of them (in parallel) before
   * resolving. Errors from middleware/listeners are caught, reported via
   * 'bus:error', and returned in `errors` rather than rejecting the call.
   *
   * @param {string} eventName
   * @param {*} [payload]
   * @returns {Promise<EmitResult>}
   */
  async function emitAsync(eventName, payload) {
    validateEventName(eventName);
    const context = createContext(eventName, payload);

    await runMiddlewaresAsync(context);
    recordHistory(context);

    if (context.cancelled) {
      return { cancelled: true, listenerCount: 0, errors: [] };
    }

    const matched = collectListeners(eventName);
    const meta = buildMeta(context);
    const errors = [];

    await Promise.all(matched.map(async (entry) => {
      try {
        await entry.invoke(context.payload, meta);
      } catch (err) {
        errors.push(err);
        reportError(eventName, err);
      }
    }));

    return { cancelled: false, listenerCount: matched.length, errors };
  }

  // -- convenience ---------------------------------------------------------

  /**
   * Resolves the next time `pattern` is emitted (respecting middleware
   * cancellation, i.e. cancelled emits do not resolve this promise).
   * @param {string} pattern
   * @param {object} [opts]
   * @param {number} [opts.timeoutMs] Reject if the event hasn't fired in time.
   * @returns {Promise<{payload: *, meta: EventMeta}>}
   */
  function waitFor(pattern, opts = {}) {
    validateEventName(pattern);
    return new Promise((resolve, reject) => {
      let timer = null;
      const unsubscribe = once(pattern, (payload, meta) => {
        if (timer) clearTimeout(timer);
        resolve({ payload, meta });
      });

      if (Number.isFinite(opts.timeoutMs)) {
        timer = setTimeout(() => {
          unsubscribe();
          reject(new Error(`"${pattern}" olayı ${opts.timeoutMs}ms içinde tetiklenmedi.`));
        }, opts.timeoutMs);
      }
    });
  }

  return {
    // constants, useful for consumers and tests
    WILDCARD,

    // listener registry
    on,
    once,
    off,
    onAny,
    offAny,
    removeAllListeners,
    listenerCount,
    eventNames,

    // middleware
    use,
    clearMiddlewares,

    // emit
    emit,
    emitAsync,
    waitFor,

    // history
    getHistory,
    clearHistory,

    // error reporting
    onError,
  };
}

// ---------------------------------------------------------------------------
// Default singleton
// ---------------------------------------------------------------------------

const defaultBus = createEventBus();

module.exports = {
  WILDCARD,

  on: defaultBus.on,
  once: defaultBus.once,
  off: defaultBus.off,
  onAny: defaultBus.onAny,
  offAny: defaultBus.offAny,
  removeAllListeners: defaultBus.removeAllListeners,
  listenerCount: defaultBus.listenerCount,
  eventNames: defaultBus.eventNames,

  use: defaultBus.use,
  clearMiddlewares: defaultBus.clearMiddlewares,

  emit: defaultBus.emit,
  emitAsync: defaultBus.emitAsync,
  waitFor: defaultBus.waitFor,

  getHistory: defaultBus.getHistory,
  clearHistory: defaultBus.clearHistory,

  onError: defaultBus.onError,

  // Exposed for unit testing and advanced use (multiple isolated buses).
  createEventBus,
};

'use strict';

// core/logger.js
// Responsibility: Structured, leveled logging for Jarvis.
//
// Features:
//   - Levels: debug < info < warn < error, filtered live against
//     config.js's logging.level / logging.enabled settings (no caching —
//     every log() call re-reads the current config, so runtime changes to
//     settings.json via updateSetting() take effect immediately)
//   - Fixed line format: [YYYY-MM-DD HH:mm:ss] [LEVEL] Mesaj
//   - ANSI-colored console output (no external deps), plain text to file
//   - One log file per day under logs/<YYYY-MM-DD>.log, directory
//     auto-created on first write
//   - Emits a 'log' event on core/eventBus.js for every accepted line, so
//     any other module (UI, remote logger, alerting, ...) can subscribe to
//     the live log stream without touching this file
//   - Namespaced child loggers via logger.child('ai') -> "[ai] mesaj"
//   - Factory (createLogger) for isolated/testable instances, plus a
//     ready-to-use default singleton
//   - Only core Node modules (fs, path) plus the project's own config.js /
//     eventBus.js — no external packages

const fs = require('fs');
const path = require('path');

const defaultConfigStore = require('./config');
const defaultEventBus = require('./eventBus');

// ---------------------------------------------------------------------------
// Levels & colors
// ---------------------------------------------------------------------------

/** Severity order used for filtering: lower number = more verbose. */
const LEVELS = Object.freeze({
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
});

const LEVEL_NAMES = Object.freeze(Object.keys(LEVELS));

/** ANSI color codes per level (console output only, never written to file). */
const COLORS = Object.freeze({
  debug: '\x1b[36m', // cyan
  info: '\x1b[32m', // green
  warn: '\x1b[33m', // yellow
  error: '\x1b[31m', // red
});
const COLOR_RESET = '\x1b[0m';

// ---------------------------------------------------------------------------
// Pure helpers (standalone so they're trivially unit-testable)
// ---------------------------------------------------------------------------

/** @param {number|string} value @returns {string} */
function pad2(value) {
  return String(value).padStart(2, '0');
}

/**
 * Formats a Date as "YYYY-MM-DD HH:mm:ss" (local time, no external deps).
 * @param {Date} date
 * @returns {string}
 */
function formatTimestamp(date) {
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const HH = pad2(date.getHours());
  const MI = pad2(date.getMinutes());
  const SS = pad2(date.getSeconds());
  return `${yyyy}-${mm}-${dd} ${HH}:${MI}:${SS}`;
}

/**
 * Formats just the date portion, used for the daily log file name.
 * @param {Date} date
 * @returns {string}
 */
function formatDateStamp(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Converts an arbitrary extra argument (object, Error, primitive, ...) into
 * a printable string appended after the main message.
 * @param {*} value
 * @returns {string}
 */
function stringifyArg(value) {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Builds the final "[timestamp] [LEVEL] message" line (no color codes).
 * @param {string} level
 * @param {string} message
 * @param {Date} date
 * @returns {string}
 */
function formatLine(level, message, date) {
  return `[${formatTimestamp(date)}] [${level.toUpperCase()}] ${message}`;
}

/**
 * @param {string} level
 * @param {string} line
 * @param {boolean} useColor
 * @returns {string}
 */
function colorize(level, line, useColor) {
  if (!useColor) return line;
  const color = COLORS[level] || '';
  return `${color}${line}${COLOR_RESET}`;
}

/** @param {string} level @returns {boolean} */
function isValidLevel(level) {
  return Object.prototype.hasOwnProperty.call(LEVELS, level);
}

// ---------------------------------------------------------------------------
// Logger factory
// ---------------------------------------------------------------------------

/**
 * Creates an independent logger instance.
 *
 * @param {object} [options]
 * @param {object} [options.configStore] Object exposing getSetting(), used to read
 *   `logging.level` / `logging.enabled`. Defaults to core/config.js's singleton.
 *   Pass `null` to disable config integration (always logs at 'debug').
 * @param {object} [options.eventBus] Object exposing emit(). Defaults to
 *   core/eventBus.js's singleton. Pass `null` to disable bus integration.
 * @param {string} [options.logsDir] Directory log files are written to
 *   (default: "<project root>/logs").
 * @param {string} [options.namespace] Tag prefixed to every message, e.g. "ai".
 * @param {boolean} [options.console] Enable console output (default true).
 * @param {boolean} [options.file] Enable file output (default true).
 * @param {boolean} [options.colors] Enable ANSI colors (default: auto-detect TTY,
 *   disabled when NO_COLOR is set).
 * @param {() => Date} [options.now] Clock override, mainly for tests.
 * @returns {object} The logger API.
 */
function createLogger(options = {}) {
  const configStore = options.configStore !== undefined ? options.configStore : defaultConfigStore;
  const eventBus = options.eventBus !== undefined ? options.eventBus : defaultEventBus;
  const logsDir = options.logsDir || path.join(__dirname, '..', 'logs');
  const namespace = options.namespace || null;
  const consoleEnabled = options.console !== false;
  const fileEnabled = options.file !== false;
  const now = typeof options.now === 'function' ? options.now : () => new Date();
  const colorsEnabled = options.colors !== undefined
    ? options.colors
    : Boolean(process.stdout && process.stdout.isTTY) && !process.env.NO_COLOR;

  let dirEnsured = false;

  /** @returns {string} Current minimum level to log at ('debug' if unavailable). */
  function readLevel() {
    if (!configStore || typeof configStore.getSetting !== 'function') return 'debug';
    try {
      const level = configStore.getSetting('logging.level', 'info');
      return isValidLevel(level) ? level : 'info';
    } catch {
      return 'info';
    }
  }

  /** @returns {boolean} Whether logging is enabled at all. */
  function readEnabled() {
    if (!configStore || typeof configStore.getSetting !== 'function') return true;
    try {
      return configStore.getSetting('logging.enabled', true) !== false;
    } catch {
      return true;
    }
  }

  function ensureLogsDir() {
    if (dirEnsured) return true;
    try {
      if (!fs.existsSync(logsDir)) {
        fs.mkdirSync(logsDir, { recursive: true });
      }
      dirEnsured = true;
      return true;
    } catch (error) {
      // Can't create logs dir: degrade to console-only rather than throwing.
      // eslint-disable-next-line no-console
      console.error(`Logger: logs klasörü oluşturulamadı (${logsDir}): ${error.message}`);
      return false;
    }
  }

  /** @param {Date} date @returns {string} Absolute path to that day's log file. */
  function logFilePath(date) {
    return path.join(logsDir, `${formatDateStamp(date)}.log`);
  }

  /**
   * @param {string} line
   * @param {Date} date
   */
  function writeToFile(line, date) {
    if (!fileEnabled) return;
    if (!ensureLogsDir()) return;
    try {
      fs.appendFileSync(logFilePath(date), line + '\n', 'utf8');
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(`Logger: log dosyasına yazılamadı: ${error.message}`);
    }
  }

  /**
   * @param {string} level
   * @param {string} line
   */
  function writeToConsole(level, line) {
    if (!consoleEnabled) return;
    const colored = colorize(level, line, colorsEnabled);
    const method = level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'log';
    // eslint-disable-next-line no-console
    console[method](colored);
  }

  /**
   * @param {string} level
   * @param {string} message
   * @param {Date} date
   * @param {Array} [extraArgs]
   */
  function emitLogEvent(level, message, date, extraArgs) {
    if (!eventBus || typeof eventBus.emit !== 'function') return;
    try {
      eventBus.emit('log', {
        level,
        message,
        namespace,
        timestamp: date.getTime(),
        args: extraArgs && extraArgs.length > 0 ? extraArgs : undefined,
      });
    } catch {
      // A misbehaving bus listener must never break logging itself.
    }
  }

  /**
   * Core logging primitive used by debug()/info()/warn()/error(). Applies
   * the config-driven level/enabled filter, then writes to console, file,
   * and the event bus (whichever are enabled).
   *
   * @param {'debug'|'info'|'warn'|'error'} level
   * @param {string} message
   * @param {...*} extraArgs Extra values appended to the message (objects
   *   are JSON-stringified, Errors print their stack).
   */
  function log(level, message, ...extraArgs) {
    if (!isValidLevel(level)) {
      throw new TypeError(`Geçersiz log seviyesi: "${level}". Beklenen: ${LEVEL_NAMES.join(', ')}.`);
    }
    if (!readEnabled()) return;
    if (LEVELS[level] < LEVELS[readLevel()]) return;

    const date = now();
    const prefix = namespace ? `[${namespace}] ` : '';
    const extraText = extraArgs.length > 0 ? ' ' + extraArgs.map(stringifyArg).join(' ') : '';
    const fullMessage = `${prefix}${message}${extraText}`;
    const line = formatLine(level, fullMessage, date);

    writeToConsole(level, line);
    writeToFile(line, date);
    emitLogEvent(level, fullMessage, date, extraArgs);
  }

  const debug = (message, ...args) => log('debug', message, ...args);
  const info = (message, ...args) => log('info', message, ...args);
  const warn = (message, ...args) => log('warn', message, ...args);
  const error = (message, ...args) => log('error', message, ...args);

  /**
   * Creates a namespaced child logger that shares this logger's config/
   * eventBus wiring and output targets, tagging every line with
   * `childNamespace` (nested under the parent's namespace, if any).
   *
   * @param {string} childNamespace
   * @returns {object} A new logger instance.
   */
  function child(childNamespace) {
    const combined = namespace ? `${namespace}:${childNamespace}` : childNamespace;
    return createLogger({
      configStore,
      eventBus,
      logsDir,
      namespace: combined,
      console: consoleEnabled,
      file: fileEnabled,
      colors: colorsEnabled,
      now,
    });
  }

  return {
    LEVELS,
    log,
    debug,
    info,
    warn,
    error,
    child,
    getLevel: readLevel,
    isEnabled: readEnabled,
    logFilePath: () => logFilePath(now()),
  };
}

// ---------------------------------------------------------------------------
// Default singleton
// ---------------------------------------------------------------------------

const defaultLogger = createLogger();

module.exports = {
  LEVELS,
  log: defaultLogger.log,
  debug: defaultLogger.debug,
  info: defaultLogger.info,
  warn: defaultLogger.warn,
  error: defaultLogger.error,
  child: defaultLogger.child,
  getLevel: defaultLogger.getLevel,
  isEnabled: defaultLogger.isEnabled,
  logFilePath: defaultLogger.logFilePath,

  // Exposed for unit testing and advanced use (multiple isolated loggers).
  createLogger,
};

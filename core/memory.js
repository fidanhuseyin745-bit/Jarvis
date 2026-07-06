/**
 * core/memory.js
 * ---------------------------------------------------------------------------
 * A tiny, dependency-free, file-based key/value "memory" store.
 *
 * Each key is persisted as its own JSON file inside a "memory" directory
 * (created automatically on first use). Both synchronous and asynchronous
 * APIs are provided so this module can be used from either callback/promise
 * based code or simple scripts.
 *
 * Design notes:
 *  - No external npm packages are used; only Node's built-in `fs` and `path`
 *    modules.
 *  - Writes are "atomic": data is first written to a temporary file and then
 *    renamed into place, so a crash mid-write can never leave a half-written
 *    (corrupted) JSON file behind.
 *  - Reads defend against corruption anyway (e.g. files edited by hand,
 *    truncated by a full disk, etc.) by catching JSON parse errors,
 *    quarantining the bad file, and treating the key as missing rather than
 *    throwing and crashing the caller.
 *  - Keys are validated/sanitized before being turned into file names to
 *    avoid path traversal (e.g. a key of "../../etc/passwd").
 *
 * Public API (all exported from module.exports):
 *
 *   Synchronous:
 *     saveSync(key, value)
 *     loadSync(key, [defaultValue])
 *     removeSync(key)
 *     clearSync()
 *     getAllSync()
 *
 *   Asynchronous (Promise-based):
 *     save(key, value)
 *     load(key, [defaultValue])
 *     remove(key)
 *     clear()
 *     getAll()
 *
 *   Utility:
 *     existsSync(key) / exists(key)
 *     keysSync() / keys()
 *     MemoryStore  - class for creating independent stores with a custom
 *                    directory (useful for tests or multiple namespaces).
 *     createMemory(options) - factory returning a bound API for a custom dir.
 * ---------------------------------------------------------------------------
 */

'use strict';

const fs = require('fs');
const path = require('path');

// -----------------------------------------------------------------------
// Constants
// -----------------------------------------------------------------------

/** Default directory (relative to process.cwd()) where memory is stored. */
const DEFAULT_MEMORY_DIR = path.join(process.cwd(), 'memory');

/** Extension used for stored entries. */
const FILE_EXTENSION = '.json';

/** Only these characters are allowed in a raw key before encoding. */
const SAFE_KEY_PATTERN = /^[A-Za-z0-9 _\-.:@]+$/;

// -----------------------------------------------------------------------
// Internal helpers
// -----------------------------------------------------------------------

/**
 * Validates and converts a user-supplied key into a filesystem-safe file
 * name. Throws a TypeError for invalid input so problems are caught early
 * rather than silently writing to an unexpected location.
 *
 * @param {string} key
 * @returns {string} a safe file name (without directory or extension)
 */
function sanitizeKey(key) {
  if (typeof key !== 'string' || key.trim().length === 0) {
    throw new TypeError('Memory key must be a non-empty string.');
  }

  // Reject anything containing path separators or traversal sequences
  // outright, regardless of what SAFE_KEY_PATTERN would otherwise allow.
  if (key.includes('/') || key.includes('\\') || key.includes('..')) {
    throw new TypeError(`Invalid memory key "${key}": path separators are not allowed.`);
  }

  if (!SAFE_KEY_PATTERN.test(key)) {
    throw new TypeError(
      `Invalid memory key "${key}": only letters, numbers, spaces and _ - . : @ are allowed.`
    );
  }

  // Encode to be extra safe for exotic filesystems, then keep it readable.
  return encodeURIComponent(key);
}

/**
 * Reverses sanitizeKey() so getAll()/keys() can return the original keys.
 * @param {string} fileBaseName
 * @returns {string}
 */
function unsanitizeKey(fileBaseName) {
  try {
    return decodeURIComponent(fileBaseName);
  } catch (_err) {
    // If for some reason it can't be decoded, fall back to the raw name
    // rather than throwing away the entry entirely.
    return fileBaseName;
  }
}

/**
 * Builds the absolute path to the JSON file backing a given key.
 * @param {string} dir
 * @param {string} key
 * @returns {string}
 */
function getFilePath(dir, key) {
  const safeName = sanitizeKey(key);
  return path.join(dir, safeName + FILE_EXTENSION);
}

/**
 * Generates a collision-resistant temporary file path used for atomic
 * writes (write to temp, then rename over the real file).
 * @param {string} filePath
 * @returns {string}
 */
function getTempFilePath(filePath) {
  const rand = Math.random().toString(36).slice(2);
  return `${filePath}.${process.pid}.${rand}.tmp`;
}

/**
 * Safely parses a JSON string. On failure, returns a sentinel object
 * describing the corruption instead of throwing, so callers can decide how
 * to react (e.g. quarantine the file, log a warning, treat as missing).
 *
 * @param {string} raw
 * @returns {{ ok: true, value: * } | { ok: false, error: Error }}
 */
function safeJSONParse(raw) {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (err) {
    return { ok: false, error: err };
  }
}

/**
 * Moves a corrupted file aside (rather than deleting it) so the data isn't
 * silently lost, and logs a warning. Best-effort: failures to quarantine
 * are swallowed since we're already in an error-recovery path.
 *
 * @param {string} filePath
 */
function quarantineCorruptFileSync(filePath) {
  try {
    const quarantinePath = `${filePath}.corrupt-${Date.now()}`;
    fs.renameSync(filePath, quarantinePath);
    console.warn(
      `[core/memory] Corrupted memory file detected and quarantined: ` +
        `${filePath} -> ${quarantinePath}`
    );
  } catch (err) {
    console.warn(`[core/memory] Failed to quarantine corrupted file ${filePath}:`, err.message);
  }
}

/** Async counterpart of quarantineCorruptFileSync. */
async function quarantineCorruptFile(filePath) {
  try {
    const quarantinePath = `${filePath}.corrupt-${Date.now()}`;
    await fs.promises.rename(filePath, quarantinePath);
    console.warn(
      `[core/memory] Corrupted memory file detected and quarantined: ` +
        `${filePath} -> ${quarantinePath}`
    );
  } catch (err) {
    console.warn(`[core/memory] Failed to quarantine corrupted file ${filePath}:`, err.message);
  }
}

/** Ensures the memory directory exists (sync). */
function ensureDirSync(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** Ensures the memory directory exists (async). */
async function ensureDir(dir) {
  await fs.promises.mkdir(dir, { recursive: true });
}

/**
 * Lists the *.json entry files currently in the memory directory (sync).
 * Returns an empty array if the directory doesn't exist yet.
 */
function listEntryFilesSync(dir) {
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return names.filter((name) => name.endsWith(FILE_EXTENSION));
}

/** Async counterpart of listEntryFilesSync. */
async function listEntryFiles(dir) {
  let names;
  try {
    names = await fs.promises.readdir(dir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  return names.filter((name) => name.endsWith(FILE_EXTENSION));
}

// -----------------------------------------------------------------------
// MemoryStore class
// -----------------------------------------------------------------------

/**
 * A self-contained memory store rooted at a particular directory. Most
 * users can ignore this class and use the default module-level functions
 * (backed by a single default instance), but it's exposed for cases where
 * multiple independent stores are needed (tests, namespacing, etc).
 */
class MemoryStore {
  /**
   * @param {Object} [options]
   * @param {string} [options.dir] - directory to store entries in.
   * @param {number} [options.jsonIndent] - pretty-print indent (default 2).
   */
  constructor(options = {}) {
    this.dir = options.dir ? path.resolve(options.dir) : DEFAULT_MEMORY_DIR;
    this.jsonIndent = Number.isInteger(options.jsonIndent) ? options.jsonIndent : 2;
  }

  // ---------------------------------------------------------------------
  // SYNCHRONOUS API
  // ---------------------------------------------------------------------

  /**
   * Persists `value` under `key`, overwriting any previous value.
   * @param {string} key
   * @param {*} value - anything JSON-serializable.
   */
  saveSync(key, value) {
    ensureDirSync(this.dir);
    const filePath = getFilePath(this.dir, key);
    const tempPath = getTempFilePath(filePath);

    let serialized;
    try {
      serialized = JSON.stringify(value, null, this.jsonIndent);
    } catch (err) {
      throw new TypeError(`Value for key "${key}" is not JSON-serializable: ${err.message}`);
    }

    // Write to a temp file first, then rename atomically into place so a
    // crash mid-write never leaves a corrupted entry on disk.
    fs.writeFileSync(tempPath, serialized, 'utf8');
    fs.renameSync(tempPath, filePath);

    return true;
  }

  /**
   * Loads the value stored under `key`.
   * @param {string} key
   * @param {*} [defaultValue] - returned if the key doesn't exist or is corrupted.
   * @returns {*}
   */
  loadSync(key, defaultValue = undefined) {
    const filePath = getFilePath(this.dir, key);

    let raw;
    try {
      raw = fs.readFileSync(filePath, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return defaultValue;
      throw err;
    }

    const parsed = safeJSONParse(raw);
    if (!parsed.ok) {
      quarantineCorruptFileSync(filePath);
      return defaultValue;
    }

    return parsed.value;
  }

  /**
   * Removes the entry for `key`, if present. Never throws if the key is
   * already absent.
   * @param {string} key
   * @returns {boolean} true if a file was actually removed.
   */
  removeSync(key) {
    const filePath = getFilePath(this.dir, key);
    try {
      fs.unlinkSync(filePath);
      return true;
    } catch (err) {
      if (err.code === 'ENOENT') return false;
      throw err;
    }
  }

  /**
   * Removes every entry from the store. The memory directory itself is
   * kept (so subsequent saves don't need to recreate it), only its
   * contents are cleared.
   * @returns {number} number of entries removed.
   */
  clearSync() {
    const files = listEntryFilesSync(this.dir);
    let removed = 0;
    for (const file of files) {
      try {
        fs.unlinkSync(path.join(this.dir, file));
        removed += 1;
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
    return removed;
  }

  /**
   * Returns every stored key/value pair as a plain object. Entries that
   * are corrupted are skipped (and quarantined) rather than aborting the
   * whole call.
   * @returns {Object<string, *>}
   */
  getAllSync() {
    const files = listEntryFilesSync(this.dir);
    const result = {};

    for (const file of files) {
      const filePath = path.join(this.dir, file);
      const baseName = file.slice(0, -FILE_EXTENSION.length);
      const key = unsanitizeKey(baseName);

      let raw;
      try {
        raw = fs.readFileSync(filePath, 'utf8');
      } catch (err) {
        if (err.code === 'ENOENT') continue; // removed between readdir and read
        throw err;
      }

      const parsed = safeJSONParse(raw);
      if (!parsed.ok) {
        quarantineCorruptFileSync(filePath);
        continue;
      }

      result[key] = parsed.value;
    }

    return result;
  }

  /**
   * Returns just the list of currently stored keys.
   * @returns {string[]}
   */
  keysSync() {
    return listEntryFilesSync(this.dir).map((file) =>
      unsanitizeKey(file.slice(0, -FILE_EXTENSION.length))
    );
  }

  /**
   * @param {string} key
   * @returns {boolean} whether an entry exists for `key`.
   */
  existsSync(key) {
    const filePath = getFilePath(this.dir, key);
    return fs.existsSync(filePath);
  }

  // ---------------------------------------------------------------------
  // ASYNCHRONOUS (Promise-based) API
  // ---------------------------------------------------------------------

  /**
   * Async version of saveSync().
   * @param {string} key
   * @param {*} value
   * @returns {Promise<boolean>}
   */
  async save(key, value) {
    await ensureDir(this.dir);
    const filePath = getFilePath(this.dir, key);
    const tempPath = getTempFilePath(filePath);

    let serialized;
    try {
      serialized = JSON.stringify(value, null, this.jsonIndent);
    } catch (err) {
      throw new TypeError(`Value for key "${key}" is not JSON-serializable: ${err.message}`);
    }

    await fs.promises.writeFile(tempPath, serialized, 'utf8');
    await fs.promises.rename(tempPath, filePath);

    return true;
  }

  /**
   * Async version of loadSync().
   * @param {string} key
   * @param {*} [defaultValue]
   * @returns {Promise<*>}
   */
  async load(key, defaultValue = undefined) {
    const filePath = getFilePath(this.dir, key);

    let raw;
    try {
      raw = await fs.promises.readFile(filePath, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return defaultValue;
      throw err;
    }

    const parsed = safeJSONParse(raw);
    if (!parsed.ok) {
      await quarantineCorruptFile(filePath);
      return defaultValue;
    }

    return parsed.value;
  }

  /**
   * Async version of removeSync().
   * @param {string} key
   * @returns {Promise<boolean>}
   */
  async remove(key) {
    const filePath = getFilePath(this.dir, key);
    try {
      await fs.promises.unlink(filePath);
      return true;
    } catch (err) {
      if (err.code === 'ENOENT') return false;
      throw err;
    }
  }

  /**
   * Async version of clearSync().
   * @returns {Promise<number>}
   */
  async clear() {
    const files = await listEntryFiles(this.dir);
    let removed = 0;

    await Promise.all(
      files.map(async (file) => {
        try {
          await fs.promises.unlink(path.join(this.dir, file));
          removed += 1;
        } catch (err) {
          if (err.code !== 'ENOENT') throw err;
        }
      })
    );

    return removed;
  }

  /**
   * Async version of getAllSync().
   * @returns {Promise<Object<string, *>>}
   */
  async getAll() {
    const files = await listEntryFiles(this.dir);
    const result = {};

    await Promise.all(
      files.map(async (file) => {
        const filePath = path.join(this.dir, file);
        const baseName = file.slice(0, -FILE_EXTENSION.length);
        const key = unsanitizeKey(baseName);

        let raw;
        try {
          raw = await fs.promises.readFile(filePath, 'utf8');
        } catch (err) {
          if (err.code === 'ENOENT') return; // removed between readdir and read
          throw err;
        }

        const parsed = safeJSONParse(raw);
        if (!parsed.ok) {
          await quarantineCorruptFile(filePath);
          return;
        }

        result[key] = parsed.value;
      })
    );

    return result;
  }

  /**
   * Async version of keysSync().
   * @returns {Promise<string[]>}
   */
  async keys() {
    const files = await listEntryFiles(this.dir);
    return files.map((file) => unsanitizeKey(file.slice(0, -FILE_EXTENSION.length)));
  }

  /**
   * Async version of existsSync().
   * @param {string} key
   * @returns {Promise<boolean>}
   */
  async exists(key) {
    const filePath = getFilePath(this.dir, key);
    try {
      await fs.promises.access(filePath, fs.constants.F_OK);
      return true;
    } catch (_err) {
      return false;
    }
  }
}

// -----------------------------------------------------------------------
// Default instance + factory
// -----------------------------------------------------------------------

/**
 * Creates an independent memory API bound to a specific directory. Handy
 * for tests (use a temp dir) or for namespacing different kinds of data
 * into separate folders.
 *
 * @param {Object} [options]
 * @param {string} [options.dir]
 * @param {number} [options.jsonIndent]
 * @returns {MemoryStore}
 */
function createMemory(options) {
  return new MemoryStore(options);
}

// The default store, used by the module-level convenience functions below.
const defaultStore = new MemoryStore({ dir: DEFAULT_MEMORY_DIR });

// -----------------------------------------------------------------------
// Module exports
// -----------------------------------------------------------------------

module.exports = {
  // Class + factory, for advanced/custom usage.
  MemoryStore,
  createMemory,

  // The directory the default store writes to (exposed for convenience,
  // e.g. so calling code can print it or check it in tests).
  MEMORY_DIR: defaultStore.dir,

  // ---- Synchronous convenience API (bound to the default store) --------
  saveSync: (key, value) => defaultStore.saveSync(key, value),
  loadSync: (key, defaultValue) => defaultStore.loadSync(key, defaultValue),
  removeSync: (key) => defaultStore.removeSync(key),
  clearSync: () => defaultStore.clearSync(),
  getAllSync: () => defaultStore.getAllSync(),
  keysSync: () => defaultStore.keysSync(),
  existsSync: (key) => defaultStore.existsSync(key),

  // ---- Asynchronous convenience API (bound to the default store) -------
  save: (key, value) => defaultStore.save(key, value),
  load: (key, defaultValue) => defaultStore.load(key, defaultValue),
  remove: (key) => defaultStore.remove(key),
  clear: () => defaultStore.clear(),
  getAll: () => defaultStore.getAll(),
  keys: () => defaultStore.keys(),
  exists: (key) => defaultStore.exists(key),
};

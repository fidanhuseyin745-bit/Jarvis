'use strict';

// =============================================================================
// core/moduleManager.js
// -----------------------------------------------------------------------------
// Responsibility: Central registry and lifecycle controller for all Jarvis
// modules/plugins. Provides dynamic loading, unloading, reloading, dependency
// resolution (DAG), lifecycle hooks (init, start, stop, destroy), and status
// monitoring.
//
// Design notes:
//   - Node.js 22+ compatible, built-in modules only.
//   - Uses strict state machines to prevent invalid lifecycle transitions.
//   - Topological sorting ensures modules start AFTER their dependencies and
//     stop BEFORE their dependencies.
//   - Clears `require.cache` on unload to enable true hot-reloading.
//   - Follows SOLID principles, injecting shared dependencies into modules.
//
// Expected collaborator interfaces (soft dependencies, safely stubbed):
//   - core/config.js
//   - core/logger.js
//   - core/eventBus.js
//   - core/commandManager.js
//   - core/memory.js
// =============================================================================

const fs = require('fs');
const fsPromises = require('fs/promises');
const path = require('path');
const { EventEmitter } = require('events');
const { performance } = require('perf_hooks');

// -----------------------------------------------------------------------------
// Safe Dependency Injection & Fallbacks
// -----------------------------------------------------------------------------

/**
 * Attempts to safely require a relative module, returning a fallback if it fails.
 * @param {string} relativePath 
 * @param {() => *} fallbackFactory 
 * @returns {*}
 */
function safeRequire(relativePath, fallbackFactory) {
  try {
    // eslint-disable-next-line import/no-dynamic-require, global-require
    return require(path.join(__dirname, relativePath));
  } catch (error) {
    return fallbackFactory();
  }
}

const fallbackLogger = {
  info: (msg, meta) => console.log('[INFO][moduleManager]', msg, meta || ''),
  warn: (msg, meta) => console.warn('[WARN][moduleManager]', msg, meta || ''),
  error: (msg, meta) => console.error('[ERROR][moduleManager]', msg, meta || ''),
  debug: (msg, meta) => console.debug('[DEBUG][moduleManager]', msg, meta || ''),
};

const fallbackConfig = { getSetting: (_k, def) => def, setSetting: () => {} };
const fallbackEventBus = new EventEmitter();
const fallbackCommandManager = { registerCommand: () => {}, unregisterCommand: () => {} };
const fallbackMemory = { get: () => null, set: () => {}, delete: () => {}, has: () => false };

const logger = safeRequire('./logger', () => fallbackLogger);
const config = safeRequire('./config', () => fallbackConfig);
const eventBus = safeRequire('./eventBus', () => fallbackEventBus);
const commandManager = safeRequire('./commandManager', () => fallbackCommandManager);
const memory = safeRequire('./memory', () => fallbackMemory);

// -----------------------------------------------------------------------------
// Enums & Constants
// -----------------------------------------------------------------------------

/**
 * Enum representing the absolute lifecycle state of a module.
 * @readonly
 * @enum {string}
 */
const MODULE_STATE = {
  UNLOADED: 'UNLOADED',
  LOADING: 'LOADING',
  LOADED: 'LOADED',
  STARTING: 'STARTING',
  RUNNING: 'RUNNING',
  STOPPING: 'STOPPING',
  STOPPED: 'STOPPED',
  UNLOADING: 'UNLOADING',
  ERROR: 'ERROR',
};

const DEFAULT_TIMEOUT_MS = 10000;

// -----------------------------------------------------------------------------
// Type Definitions
// -----------------------------------------------------------------------------

/**
 * @typedef {object} ModuleMetadata
 * @property {string} id - Unique identifier (e.g., 'core.database').
 * @property {string} name - Human readable name.
 * @property {string} version - Semantic version.
 * @property {string} [description] - Short description.
 * @property {string} [author] - Module author.
 * @property {string[]} [dependencies] - Array of module IDs this module depends on.
 */

/**
 * @typedef {object} ModuleContext
 * @property {string} moduleId - The ID of the module receiving the context.
 * @property {ModuleManager} moduleManager - Reference to the ModuleManager instance.
 * @property {object} logger - Logger instance.
 * @property {object} config - Config instance.
 * @property {object} eventBus - Global event bus.
 * @property {object} commandManager - Command manager instance.
 * @property {object} memory - Shared memory store instance.
 */

/**
 * @typedef {object} ModuleDefinition
 * @property {ModuleMetadata} metadata - Metadata detailing identity and dependencies.
 * @property {(context: ModuleContext) => Promise<void>|void} [init] - Hook called when loaded into memory.
 * @property {(context: ModuleContext) => Promise<void>|void} [start] - Hook called to begin execution.
 * @property {(context: ModuleContext) => Promise<void>|void} [stop] - Hook called to halt execution.
 * @property {(context: ModuleContext) => Promise<void>|void} [destroy] - Hook called before removal from memory.
 */

/**
 * @typedef {object} ModuleManagerOptions
 * @property {number} [defaultTimeout] - Default timeout for lifecycle methods in ms.
 * @property {object} [loggerInstance]
 * @property {object} [eventBusInstance]
 * @property {object} [configInstance]
 * @property {object} [commandManagerInstance]
 * @property {object} [memoryInstance]
 */

// -----------------------------------------------------------------------------
// Error Classes
// -----------------------------------------------------------------------------

class ModuleManagerError extends Error {
  constructor(message, code = 'MODULE_MANAGER_ERROR', moduleId = null) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.moduleId = moduleId;
    Error.captureStackTrace(this, this.constructor);
  }
}

class ModuleDefinitionError extends ModuleManagerError {
  constructor(moduleId, issues) {
    super(`Invalid module definition for "${moduleId}": ${issues.join('; ')}`, 'MODULE_DEF_ERROR', moduleId);
    this.issues = issues;
  }
}

class ModuleDependencyError extends ModuleManagerError {
  constructor(moduleId, message) {
    super(`Dependency error for "${moduleId}": ${message}`, 'MODULE_DEP_ERROR', moduleId);
  }
}

class ModuleStateError extends ModuleManagerError {
  constructor(moduleId, currentState, attemptedAction) {
    super(`Cannot ${attemptedAction} module "${moduleId}" while in state ${currentState}`, 'MODULE_STATE_ERROR', moduleId);
    this.currentState = currentState;
    this.attemptedAction = attemptedAction;
  }
}

class ModuleTimeoutError extends ModuleManagerError {
  constructor(moduleId, action, timeoutMs) {
    super(`Action "${action}" on module "${moduleId}" timed out after ${timeoutMs}ms`, 'MODULE_TIMEOUT_ERROR', moduleId);
  }
}

class ModuleNotFoundError extends ModuleManagerError {
  constructor(moduleIdOrPath) {
    super(`Module not found: "${moduleIdOrPath}"`, 'MODULE_NOT_FOUND', moduleIdOrPath);
  }
}

// -----------------------------------------------------------------------------
// Pure Helpers & Data Structures
// -----------------------------------------------------------------------------

/**
 * A Directed Acyclic Graph (DAG) used to resolve topological load orders and
 * detect circular dependencies amongst modules.
 */
class DependencyGraph {
  constructor() {
    this.nodes = new Set();
    this.edges = new Map(); // from -> Set<to>
    this.reverseEdges = new Map(); // to -> Set<from>
  }

  addNode(id) {
    if (!this.nodes.has(id)) {
      this.nodes.add(id);
      this.edges.set(id, new Set());
      this.reverseEdges.set(id, new Set());
    }
  }

  addEdge(fromId, toId) {
    this.addNode(fromId);
    this.addNode(toId);
    this.edges.get(fromId).add(toId);
    this.reverseEdges.get(toId).add(fromId);
  }

  hasNode(id) {
    return this.nodes.has(id);
  }

  /**
   * Retrieves modules that depend on the given ID.
   * @param {string} id 
   * @returns {string[]}
   */
  getDependents(id) {
    if (!this.reverseEdges.has(id)) return [];
    return Array.from(this.reverseEdges.get(id));
  }

  /**
   * Calculates a valid topological sort of the graph.
   * Throws if a cycle is detected.
   * @returns {string[]} Ordered array of module IDs (dependencies first).
   */
  getLoadOrder() {
    const visited = new Set();
    const visiting = new Set();
    const order = [];

    const dfs = (nodeId) => {
      if (visiting.has(nodeId)) {
        throw new Error(`Circular dependency detected involving: ${nodeId}`);
      }
      if (visited.has(nodeId)) return;

      visiting.add(nodeId);

      for (const dep of this.edges.get(nodeId)) {
        dfs(dep);
      }

      visiting.delete(nodeId);
      visited.add(nodeId);
      order.push(nodeId);
    };

    for (const node of this.nodes) {
      if (!visited.has(node)) {
        dfs(node);
      }
    }

    return order;
  }
}

/**
 * Wraps a promise with a timeout.
 * @param {Promise} promise 
 * @param {number} ms 
 * @param {Error} timeoutError 
 * @returns {Promise}
 */
async function withTimeout(promise, ms, timeoutError) {
  let timeoutId;
  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(timeoutError), ms);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Checks if a path is a valid module directory or file.
 * @param {string} absolutePath 
 * @returns {Promise<boolean>}
 */
async function isLoadablePath(absolutePath) {
  try {
    const stats = await fsPromises.stat(absolutePath);
    if (stats.isDirectory()) {
      try {
        await fsPromises.access(path.join(absolutePath, 'index.js'), fs.constants.F_OK);
        return true;
      } catch {
        try {
          await fsPromises.access(path.join(absolutePath, 'package.json'), fs.constants.F_OK);
          return true;
        } catch {
          return false;
        }
      }
    }
    return absolutePath.endsWith('.js');
  } catch {
    return false;
  }
}

// =============================================================================
// ModuleManager
// -----------------------------------------------------------------------------
// The central class managing all dynamically loaded Jarvis components.
// =============================================================================
class ModuleManager extends EventEmitter {
  /**
   * @param {ModuleManagerOptions} [options]
   */
  constructor(options = {}) {
    super();

    this._logger = options.loggerInstance || logger;
    this._eventBus = options.eventBusInstance || eventBus;
    this._config = options.configInstance || config;
    this._commandManager = options.commandManagerInstance || commandManager;
    this._memory = options.memoryInstance || memory;

    this._defaultTimeout = options.defaultTimeout || DEFAULT_TIMEOUT_MS;

    /** @type {Map<string, ModuleDefinition>} Maps module ID to its definition */
    this._modules = new Map();

    /** @type {Map<string, string>} Maps module ID to its absolute filepath */
    this._paths = new Map();

    /** @type {Map<string, string>} Maps module ID to its current STATE */
    this._states = new Map();

    /** @type {Set<string>} Set of explicitly disabled module IDs */
    this._disabledModules = new Set();

    /** @type {DependencyGraph} Graph used for topological sorting */
    this._dependencyGraph = new DependencyGraph();

    this._logger.info('ModuleManager initialized.');
  }

  // ---------------------------------------------------------------------------
  // Discovery & Registry
  // ---------------------------------------------------------------------------

  /**
   * Scans a directory for modules, validates them, and registers their paths.
   * Does NOT load or start them.
   *
   * @param {string} directoryPath - Absolute path to scan.
   * @returns {Promise<string[]>} Array of discovered module IDs.
   */
  async scanModules(directoryPath) {
    this._logger.debug(`Scanning for modules in: ${directoryPath}`);
    const discoveredIds = [];

    try {
      const items = await fsPromises.readdir(directoryPath, { withFileTypes: true });

      for (const item of items) {
        const fullPath = path.join(directoryPath, item.name);
        
        // Skip hidden files/folders
        if (item.name.startsWith('.')) continue;

        if (await isLoadablePath(fullPath)) {
          try {
            const id = this._registerPathOnly(fullPath);
            discoveredIds.push(id);
          } catch (err) {
            this._logger.warn(`Skipping invalid module at ${fullPath}: ${err.message}`);
          }
        }
      }
    } catch (error) {
      this._logger.error(`Failed to scan directory ${directoryPath}`, { error: error.message });
      throw new ModuleManagerError(`Directory scan failed: ${error.message}`);
    }

    this._logger.info(`Scan complete. Discovered ${discoveredIds.length} modules.`);
    return discoveredIds;
  }

  /**
   * Internally registers a module path by doing a lightweight require to
   * extract metadata, then immediately clears the cache.
   *
   * @param {string} absolutePath 
   * @returns {string} The registered module ID.
   * @private
   */
  _registerPathOnly(absolutePath) {
    let rawDef;
    try {
      // eslint-disable-next-line import/no-dynamic-require, global-require
      rawDef = require(absolutePath);
    } catch (err) {
      throw new ModuleLoadError(`Syntax or require error in file: ${err.message}`);
    }

    const metadata = rawDef.metadata;
    if (!metadata || !metadata.id) {
      this._clearRequireCache(absolutePath);
      throw new ModuleDefinitionError('unknown', ['Missing metadata or metadata.id']);
    }

    const id = metadata.id;

    if (this._paths.has(id)) {
      this._clearRequireCache(absolutePath);
      throw new ModuleDefinitionError(id, [`Module ID collision. Already registered from ${this._paths.get(id)}`]);
    }

    this._paths.set(id, absolutePath);
    this._states.set(id, MODULE_STATE.UNLOADED);
    
    // Add to dependency graph to track topology even before loading
    this._dependencyGraph.addNode(id);
    const deps = metadata.dependencies || [];
    for (const dep of deps) {
      this._dependencyGraph.addEdge(id, dep);
    }

    this._clearRequireCache(absolutePath);
    this._logger.debug(`Registered module path: ${id} -> ${absolutePath}`);

    return id;
  }

  // ---------------------------------------------------------------------------
  // Lifecycle Management (Load, Start, Stop, Unload)
  // ---------------------------------------------------------------------------

  /**
   * Loads a module into memory by requiring it, validating it, and calling init().
   * Checks dependencies to ensure they are at least loaded.
   *
   * @param {string} moduleId 
   * @returns {Promise<void>}
   */
  async loadModule(moduleId) {
    if (!this._paths.has(moduleId)) {
      throw new ModuleNotFoundError(moduleId);
    }

    const currentState = this._states.get(moduleId);
    if (currentState !== MODULE_STATE.UNLOADED && currentState !== MODULE_STATE.ERROR) {
      // Idempotency: If already loaded or beyond, do nothing
      return;
    }

    this._changeState(moduleId, MODULE_STATE.LOADING);

    try {
      // 1. Resolve and check dependencies first
      const loadOrder = this._getTopologicalSort();
      const moduleDeps = this._dependencyGraph.edges.get(moduleId) || new Set();

      for (const depId of moduleDeps) {
        if (!this._states.has(depId) || this._states.get(depId) === MODULE_STATE.UNLOADED) {
          throw new ModuleDependencyError(moduleId, `Missing or unloaded dependency: ${depId}`);
        }
      }

      // 2. Require the code
      const absolutePath = this._paths.get(moduleId);
      // eslint-disable-next-line import/no-dynamic-require, global-require
      const rawDef = require(absolutePath);
      const def = this._validateDefinition(moduleId, rawDef);

      this._modules.set(moduleId, def);

      // 3. Invoke init hook if present
      if (typeof def.init === 'function') {
        this._logger.debug(`Initializing module: ${moduleId}`);
        const context = this._buildContext(moduleId);
        const initPromise = Promise.resolve(def.init(context));
        await withTimeout(
          initPromise,
          this._defaultTimeout,
          new ModuleTimeoutError(moduleId, 'init', this._defaultTimeout)
        );
      }

      this._changeState(moduleId, MODULE_STATE.LOADED);
    } catch (error) {
      this._changeState(moduleId, MODULE_STATE.ERROR, error);
      throw error;
    }
  }

  /**
   * Starts a loaded module by calling its start() hook.
   * Dependencies must be RUNNING before this can start.
   *
   * @param {string} moduleId 
   * @returns {Promise<void>}
   */
  async startModule(moduleId) {
    if (this.isDisabled(moduleId)) {
      this._logger.info(`Skipping start for disabled module: ${moduleId}`);
      return;
    }

    const currentState = this._states.get(moduleId);
    
    // Auto-load if not loaded
    if (currentState === MODULE_STATE.UNLOADED) {
      await this.loadModule(moduleId);
    } else if (currentState === MODULE_STATE.RUNNING) {
      return; // Idempotent
    } else if (currentState !== MODULE_STATE.LOADED && currentState !== MODULE_STATE.STOPPED) {
      throw new ModuleStateError(moduleId, currentState, 'start');
    }

    this._changeState(moduleId, MODULE_STATE.STARTING);

    try {
      // Ensure all dependencies are RUNNING
      const moduleDeps = this._dependencyGraph.edges.get(moduleId) || new Set();
      for (const depId of moduleDeps) {
        if (this._states.get(depId) !== MODULE_STATE.RUNNING) {
          throw new ModuleDependencyError(moduleId, `Cannot start because dependency "${depId}" is not RUNNING.`);
        }
      }

      const def = this._modules.get(moduleId);

      // Invoke start hook
      if (typeof def.start === 'function') {
        const context = this._buildContext(moduleId);
        const startPromise = Promise.resolve(def.start(context));
        await withTimeout(
          startPromise,
          this._defaultTimeout,
          new ModuleTimeoutError(moduleId, 'start', this._defaultTimeout)
        );
      }

      this._changeState(moduleId, MODULE_STATE.RUNNING);
    } catch (error) {
      this._changeState(moduleId, MODULE_STATE.ERROR, error);
      throw error;
    }
  }

  /**
   * Stops a running module by calling its stop() hook.
   * Automatically stops any modules that depend on this one first.
   *
   * @param {string} moduleId 
   * @returns {Promise<void>}
   */
  async stopModule(moduleId) {
    const currentState = this._states.get(moduleId);
    if (currentState !== MODULE_STATE.RUNNING && currentState !== MODULE_STATE.STARTING) {
      return; // Already stopped or in a state where stop isn't valid
    }

    this._changeState(moduleId, MODULE_STATE.STOPPING);

    try {
      // Stop dependents first (reverse dependency graph)
      const dependents = this._dependencyGraph.getDependents(moduleId);
      for (const depId of dependents) {
        if (this._states.get(depId) === MODULE_STATE.RUNNING) {
          this._logger.info(`Cascading stop: Stopping "${depId}" because it depends on "${moduleId}"`);
          await this.stopModule(depId);
        }
      }

      const def = this._modules.get(moduleId);

      // Invoke stop hook
      if (typeof def.stop === 'function') {
        const context = this._buildContext(moduleId);
        const stopPromise = Promise.resolve(def.stop(context));
        await withTimeout(
          stopPromise,
          this._defaultTimeout,
          new ModuleTimeoutError(moduleId, 'stop', this._defaultTimeout)
        );
      }

      this._changeState(moduleId, MODULE_STATE.STOPPED);
    } catch (error) {
      this._changeState(moduleId, MODULE_STATE.ERROR, error);
      throw error;
    }
  }

  /**
   * Unloads a module from memory entirely. Stops it if running, calls destroy(),
   * deletes references, and clears the Node.js require cache so the file
   * can be freshly loaded later.
   *
   * @param {string} moduleId 
   * @returns {Promise<void>}
   */
  async unloadModule(moduleId) {
    const currentState = this._states.get(moduleId);

    if (currentState === MODULE_STATE.UNLOADED) return;

    if (currentState === MODULE_STATE.RUNNING) {
      await this.stopModule(moduleId);
    }

    this._changeState(moduleId, MODULE_STATE.UNLOADING);

    try {
      // Also must unload dependents first safely
      const dependents = this._dependencyGraph.getDependents(moduleId);
      for (const depId of dependents) {
        if (this._states.get(depId) !== MODULE_STATE.UNLOADED) {
          this._logger.info(`Cascading unload: Unloading "${depId}" because it depends on "${moduleId}"`);
          await this.unloadModule(depId);
        }
      }

      const def = this._modules.get(moduleId);
      
      // Invoke destroy hook
      if (def && typeof def.destroy === 'function') {
        const context = this._buildContext(moduleId);
        const destroyPromise = Promise.resolve(def.destroy(context));
        await withTimeout(
          destroyPromise,
          this._defaultTimeout,
          new ModuleTimeoutError(moduleId, 'destroy', this._defaultTimeout)
        );
      }

      // Cleanup internal state
      this._modules.delete(moduleId);
      
      // Purge Node require cache for true hot-reloading
      const absolutePath = this._paths.get(moduleId);
      if (absolutePath) {
        this._clearRequireCache(absolutePath);
      }

      this._changeState(moduleId, MODULE_STATE.UNLOADED);
    } catch (error) {
      this._changeState(moduleId, MODULE_STATE.ERROR, error);
      throw error;
    }
  }

  /**
   * Fully reloads a module: stops, unloads, loads, and starts again.
   * Useful during active development or when config files change.
   *
   * @param {string} moduleId 
   * @returns {Promise<void>}
   */
  async reloadModule(moduleId) {
    this._logger.info(`Initiating hot-reload for module: ${moduleId}`);
    const wasRunning = this._states.get(moduleId) === MODULE_STATE.RUNNING;

    await this.unloadModule(moduleId);
    await this.loadModule(moduleId);

    // Only start if it was running before
    if (wasRunning) {
      await this.startModule(moduleId);
    }
  }

  // ---------------------------------------------------------------------------
  // Bulk Operations
  // ---------------------------------------------------------------------------

  /**
   * Bootstraps the entire system by calculating the optimal load order based
   * on the dependency graph, loading, and starting all modules sequentially.
   *
   * @returns {Promise<void>}
   */
  async startAll() {
    this._logger.info('Starting all modules...');
    const loadOrder = this._getTopologicalSort();

    for (const moduleId of loadOrder) {
      if (this.isDisabled(moduleId)) continue;
      
      try {
        await this.loadModule(moduleId);
      } catch (err) {
        this._logger.error(`Failed to load ${moduleId} during startAll`, { err: err.message });
        continue; // Try to continue with others, though dependents will fail
      }
    }

    for (const moduleId of loadOrder) {
      if (this.isDisabled(moduleId)) continue;

      try {
        await this.startModule(moduleId);
      } catch (err) {
        this._logger.error(`Failed to start ${moduleId} during startAll`, { err: err.message });
      }
    }
    
    this._logger.info('All modules processing complete.');
  }

  /**
   * Gracefully stops and unloads all modules in reverse topological order.
   *
   * @returns {Promise<void>}
   */
  async stopAll() {
    this._logger.info('Stopping all modules...');
    const reverseOrder = this._getTopologicalSort().reverse();

    for (const moduleId of reverseOrder) {
      try {
        await this.stopModule(moduleId);
      } catch (err) {
        this._logger.warn(`Error stopping ${moduleId}: ${err.message}`);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // State Management
  // ---------------------------------------------------------------------------

  /**
   * Prevents a module from being started via startAll or auto-start mechanisms.
   * If running, this does NOT automatically stop it.
   *
   * @param {string} moduleId 
   */
  enableModule(moduleId) {
    this._disabledModules.delete(moduleId);
    this._logger.info(`Module enabled: ${moduleId}`);
    this._emitEvent('module:enabled', { moduleId });
  }

  /**
   * Marks a module as disabled.
   *
   * @param {string} moduleId 
   */
  disableModule(moduleId) {
    this._disabledModules.add(moduleId);
    this._logger.info(`Module disabled: ${moduleId}`);
    this._emitEvent('module:disabled', { moduleId });
  }

  /**
   * @param {string} moduleId 
   * @returns {boolean}
   */
  isDisabled(moduleId) {
    return this._disabledModules.has(moduleId);
  }

  /**
   * Checks if a module exists in the registry (loaded or unloaded).
   * @param {string} moduleId 
   * @returns {boolean}
   */
  hasModule(moduleId) {
    return this._paths.has(moduleId);
  }

  /**
   * Gets the active definition of a loaded module.
   * @param {string} moduleId 
   * @returns {ModuleDefinition|null}
   */
  getModule(moduleId) {
    return this._modules.get(moduleId) || null;
  }

  /**
   * Returns a snapshot of all registered modules and their current states.
   *
   * @returns {Array<{id: string, name: string, version: string, state: string, disabled: boolean}>}
   */
  listModules() {
    const list = [];
    for (const [id, pathUrl] of this._paths.entries()) {
      const state = this._states.get(id) || MODULE_STATE.UNLOADED;
      const disabled = this.isDisabled(id);
      
      // If loaded, we have rich metadata. If unloaded, we only know ID and Path.
      const def = this._modules.get(id);
      
      list.push({
        id,
        name: def?.metadata?.name || id,
        version: def?.metadata?.version || 'unknown',
        state,
        disabled,
        path: pathUrl
      });
    }
    return list.sort((a, b) => a.id.localeCompare(b.id));
  }

  /**
   * Retrieves the current lifecycle state of a specific module.
   * @param {string} moduleId 
   * @returns {string|null}
   */
  getModuleState(moduleId) {
    return this._states.get(moduleId) || null;
  }

  // ---------------------------------------------------------------------------
  // Internal Helpers
  // ---------------------------------------------------------------------------

  /**
   * Safely changes a module's state and emits lifecycle events.
   *
   * @param {string} moduleId 
   * @param {string} newState 
   * @param {Error} [error] 
   * @private
   */
  _changeState(moduleId, newState, error = null) {
    const oldState = this._states.get(moduleId);
    this._states.set(moduleId, newState);

    const payload = { moduleId, oldState, newState, timestamp: Date.now() };
    if (error) {
      payload.error = error;
      this._logger.error(`Module ${moduleId} transitioned to ERROR`, { error: error.message });
    } else {
      this._logger.debug(`Module State Change: ${moduleId} [${oldState} -> ${newState}]`);
    }

    this._emitEvent('module:stateChanged', payload);
    this._emitEvent(`module:${newState.toLowerCase()}`, payload);
  }

  /**
   * Validates a raw JavaScript object against the ModuleDefinition schema.
   *
   * @param {string} moduleId 
   * @param {*} rawDef 
   * @returns {ModuleDefinition} Normalized definition.
   * @throws {ModuleDefinitionError}
   * @private
   */
  _validateDefinition(moduleId, rawDef) {
    const issues = [];

    if (!rawDef || typeof rawDef !== 'object') {
      issues.push('Export must be an object.');
      throw new ModuleDefinitionError(moduleId, issues);
    }

    if (!rawDef.metadata || typeof rawDef.metadata !== 'object') {
      issues.push('Missing "metadata" object.');
    } else {
      if (typeof rawDef.metadata.id !== 'string') issues.push('metadata.id must be a string.');
      if (typeof rawDef.metadata.name !== 'string') issues.push('metadata.name must be a string.');
      if (typeof rawDef.metadata.version !== 'string') issues.push('metadata.version must be a string.');
      if (rawDef.metadata.dependencies && !Array.isArray(rawDef.metadata.dependencies)) {
        issues.push('metadata.dependencies must be an array of strings.');
      }
    }

    const validHooks = ['init', 'start', 'stop', 'destroy'];
    for (const hook of validHooks) {
      if (rawDef[hook] !== undefined && typeof rawDef[hook] !== 'function') {
        issues.push(`Lifecycle hook "${hook}" must be a function.`);
      }
    }

    if (issues.length > 0) {
      throw new ModuleDefinitionError(moduleId, issues);
    }

    return {
      metadata: {
        id: rawDef.metadata.id,
        name: rawDef.metadata.name,
        version: rawDef.metadata.version,
        description: rawDef.metadata.description || '',
        author: rawDef.metadata.author || '',
        dependencies: Array.isArray(rawDef.metadata.dependencies) ? rawDef.metadata.dependencies : []
      },
      init: rawDef.init,
      start: rawDef.start,
      stop: rawDef.stop,
      destroy: rawDef.destroy
    };
  }

  /**
   * Prepares the Dependency Injection context passed to all module lifecycle hooks.
   * @param {string} moduleId 
   * @returns {ModuleContext}
   * @private
   */
  _buildContext(moduleId) {
    return {
      moduleId,
      moduleManager: this,
      logger: this._logger,
      config: this._config,
      eventBus: this._eventBus,
      commandManager: this._commandManager,
      memory: this._memory
    };
  }

  /**
   * Computes the load order. Wraps DependencyGraph to convert generic errors
   * into specific ModuleManagerErrors.
   * @returns {string[]}
   * @private
   */
  _getTopologicalSort() {
    try {
      return this._dependencyGraph.getLoadOrder();
    } catch (err) {
      throw new ModuleManagerError(`Dependency resolution failed: ${err.message}`);
    }
  }

  /**
   * Deletes a module and its children from the Node.js require.cache.
   * This is necessary to pick up code changes without restarting the Node process.
   *
   * @param {string} absolutePath 
   * @private
   */
  _clearRequireCache(absolutePath) {
    const resolvedPath = require.resolve(absolutePath);
    if (require.cache[resolvedPath]) {
      delete require.cache[resolvedPath];
    }
  }

  /**
   * Emits an event to both the internal EventEmitter and the global EventBus.
   *
   * @param {string} eventName 
   * @param {object} payload 
   * @private
   */
  _emitEvent(eventName, payload) {
    try {
      this.emit(eventName, payload);
    } catch (err) {
      this._logger.error(`Internal event listener for ${eventName} threw`, { err: err.message });
    }

    if (this._eventBus && typeof this._eventBus.emit === 'function') {
      try {
        this._eventBus.emit(eventName, payload);
      } catch (err) {
        this._logger.error(`Global EventBus listener for ${eventName} threw`, { err: err.message });
      }
    }
  }
}

// =============================================================================
// Factory
// -----------------------------------------------------------------------------
// Used for testing or multiple siloed module managers.
// =============================================================================

/**
 * Creates a new ModuleManager instance.
 * @param {ModuleManagerOptions} [options] 
 * @returns {ModuleManager}
 */
function createModuleManager(options = {}) {
  return new ModuleManager(options);
}

// =============================================================================
// Default Singleton Export
// -----------------------------------------------------------------------------
// Primary entrypoint for the application.
// =============================================================================
const defaultModuleManager = createModuleManager();

defaultModuleManager.ModuleManager = ModuleManager;
defaultModuleManager.createModuleManager = createModuleManager;
defaultModuleManager.MODULE_STATE = MODULE_STATE;
defaultModuleManager.ModuleManagerError = ModuleManagerError;
defaultModuleManager.ModuleDefinitionError = ModuleDefinitionError;
defaultModuleManager.ModuleDependencyError = ModuleDependencyError;
defaultModuleManager.ModuleStateError = ModuleStateError;
defaultModuleManager.ModuleTimeoutError = ModuleTimeoutError;
defaultModuleManager.ModuleNotFoundError = ModuleNotFoundError;

module.exports = defaultModuleManager;

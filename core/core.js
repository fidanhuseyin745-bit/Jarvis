'use strict';

// =============================================================================
// core/core.js
// -----------------------------------------------------------------------------
// Responsibility: Primary Application Orchestrator & Dependency Container
// Features: Bootstrap sequence, graceful shutdown, health/telemetry monitoring,
// performance tracking, dynamic module loading, EventBus integration,
// and global uncaught error handling.
// Compatibility: Node.js 22+ (Built-in modules strictly)
// Principles: SOLID, Dependency Injection, Singleton, Factory Pattern.
// =============================================================================

const fs = require('node:fs');
const fsPromises = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const v8 = require('node:v8');
const { monitorEventLoopDelay, performance, PerformanceObserver } = require('node:perf_hooks');
const { EventEmitter } = require('node:events');
const util = require('node:util');

// =============================================================================
// Type Definitions & Enums
// =============================================================================

/**
 * @typedef {'STOPPED' | 'STARTING' | 'RUNNING' | 'STOPPING' | 'ERROR'} CoreState
 */
const SYSTEM_STATES = {
  STOPPED: 'STOPPED',
  STARTING: 'STARTING',
  RUNNING: 'RUNNING',
  STOPPING: 'STOPPING',
  ERROR: 'ERROR',
};

/**
 * @typedef {object} ModuleInterface
 * @property {string} name - Unique name of the module.
 * @property {number} [priority=100] - Boot priority (lower boots first).
 * @property {(core: Core) => Promise<void>|void} [initialize] - Lifecycle boot hook.
 * @property {(core: Core) => Promise<void>|void} [shutdown] - Lifecycle teardown hook.
 * @property {() => object} [healthCheck] - Module specific health data.
 */

/**
 * @typedef {object} HealthStatus
 * @property {string} state - Current system state.
 * @property {number} uptime - Process uptime in seconds.
 * @property {object} memory - V8 and OS memory statistics.
 * @property {object} cpu - CPU load averages.
 * @property {object} eventLoop - Event loop latency statistics.
 * @property {object} modules - Health status of registered modules.
 * @property {string} timestamp - ISO timestamp of the health check.
 */

// =============================================================================
// Custom Error Hierarchy
// =============================================================================

class CoreSystemError extends Error {
  /**
   * @param {string} message 
   * @param {string} code 
   * @param {any} [details] 
   */
  constructor(message, code, details = null) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
    Error.captureStackTrace(this, this.constructor);
  }
}

class BootstrapError extends CoreSystemError {
  constructor(message, details) {
    super(`Bootstrap failed: ${message}`, 'ERR_BOOTSTRAP_FAILED', details);
  }
}

class ShutdownError extends CoreSystemError {
  constructor(message, details) {
    super(`Graceful shutdown failed: ${message}`, 'ERR_SHUTDOWN_FAILED', details);
  }
}

class ModuleLoadError extends CoreSystemError {
  constructor(moduleName, reason) {
    super(`Failed to load module [${moduleName}]: ${reason}`, 'ERR_MODULE_LOAD');
    this.moduleName = moduleName;
  }
}

// =============================================================================
// Sub-system: System & Performance Monitor
// =============================================================================

/**
 * Monitors OS vitals, V8 heap statistics, and Event Loop lag.
 */
class SystemMonitor {
  constructor() {
    this._eventLoopMonitor = monitorEventLoopDelay({ resolution: 10 });
    this._eventLoopMonitor.enable();
    
    // Track slow synchronous executions using Node's performance observer
    this._perfObserver = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      for (const entry of entries) {
        if (entry.duration > 100) { // arbitrary 100ms threshold for "slow" sync blocks
          // Logging will be handled by the EventBus later
          process.emit('core:perf:slow_execution', entry);
        }
      }
    });
    this._perfObserver.observe({ entryTypes: ['measure', 'function'], buffered: true });
  }

  /**
   * @returns {object} Comprehensive system telemetry
   */
  getMetrics() {
    const memUsage = process.memoryUsage();
    const v8Stats = v8.getHeapStatistics();
    
    return {
      os: {
        platform: os.platform(),
        release: os.release(),
        uptime: os.uptime(),
        loadavg: os.loadavg(),
        totalMem: os.totalmem(),
        freeMem: os.freemem(),
        cpus: os.cpus().length,
      },
      process: {
        pid: process.pid,
        uptime: process.uptime(),
        memory: {
          rss: memUsage.rss,
          heapTotal: memUsage.heapTotal,
          heapUsed: memUsage.heapUsed,
          external: memUsage.external,
          arrayBuffers: memUsage.arrayBuffers || 0,
        },
        v8: {
          heapSizeLimit: v8Stats.heap_size_limit,
          totalAvailableSize: v8Stats.total_available_size,
        }
      },
      eventLoop: {
        min: this._eventLoopMonitor.min / 1e6, // Convert nanoseconds to milliseconds
        max: this._eventLoopMonitor.max / 1e6,
        mean: this._eventLoopMonitor.mean / 1e6,
        p50: this._eventLoopMonitor.percentile(50) / 1e6,
        p90: this._eventLoopMonitor.percentile(90) / 1e6,
        p99: this._eventLoopMonitor.percentile(99) / 1e6,
      }
    };
  }

  destroy() {
    this._eventLoopMonitor.disable();
    this._perfObserver.disconnect();
  }
}

// =============================================================================
// Sub-system: Dependency Injection & Module Registry
// =============================================================================

/**
 * Manages registration, dependency resolution, and lifecycle of system modules.
 */
class ServiceRegistry {
  constructor() {
    /** @type {Map<string, ModuleInterface>} */
    this._modules = new Map();
  }

  /**
   * Registers a module instance into the registry.
   * @param {ModuleInterface} moduleInstance 
   */
  register(moduleInstance) {
    if (!moduleInstance || typeof moduleInstance.name !== 'string') {
      throw new ModuleLoadError('Unknown', 'Module must be an object with a valid "name" property.');
    }
    if (this._modules.has(moduleInstance.name)) {
      throw new ModuleLoadError(moduleInstance.name, 'A module with this name is already registered.');
    }

    // Assign default priority if missing
    if (typeof moduleInstance.priority !== 'number') {
      moduleInstance.priority = 100;
    }

    this._modules.set(moduleInstance.name, moduleInstance);
  }

  /**
   * Retrieves a registered module.
   * @param {string} name 
   * @returns {ModuleInterface|undefined}
   */
  get(name) {
    return this._modules.get(name);
  }

  /**
   * Returns all modules sorted by priority (ascending).
   * @returns {ModuleInterface[]}
   */
  getSortedModules() {
    return Array.from(this._modules.values()).sort((a, b) => a.priority - b.priority);
  }

  /**
   * Returns all modules sorted by priority (descending) for shutdown.
   * @returns {ModuleInterface[]}
   */
  getReverseSortedModules() {
    return Array.from(this._modules.values()).sort((a, b) => b.priority - a.priority);
  }

  /**
   * Clears the registry.
   */
  clear() {
    this._modules.clear();
  }
}

// =============================================================================
// Sub-system: Sinyal ve Beklenmeyen Hata Yöneticisi (Signal Handler)
// =============================================================================

/**
 * Intercepts OS signals and global Node.js process errors to ensure
 * the application does not crash abruptly and initiates graceful shutdown.
 */
class ProcessSignalHandler {
  /**
   * @param {Core} coreReference 
   */
  constructor(coreReference) {
    this._core = coreReference;
    this._shuttingDown = false;

    this._handleSignal = this._handleSignal.bind(this);
    this._handleUncaughtException = this._handleUncaughtException.bind(this);
    this._handleUnhandledRejection = this._handleUnhandledRejection.bind(this);
  }

  attach() {
    process.on('SIGINT', this._handleSignal);
    process.on('SIGTERM', this._handleSignal);
    process.on('SIGQUIT', this._handleSignal);
    
    process.on('uncaughtException', this._handleUncaughtException);
    process.on('unhandledRejection', this._handleUnhandledRejection);
  }

  detach() {
    process.off('SIGINT', this._handleSignal);
    process.off('SIGTERM', this._handleSignal);
    process.off('SIGQUIT', this._handleSignal);
    
    process.off('uncaughtException', this._handleUncaughtException);
    process.off('unhandledRejection', this._handleUnhandledRejection);
  }

  async _handleSignal(signal) {
    if (this._shuttingDown) return;
    this._shuttingDown = true;
    
    this._safeLog(`Received signal: ${signal}. Initiating graceful shutdown...`, 'warn');
    
    try {
      await this._core.shutdown();
      process.exit(0);
    } catch (error) {
      this._safeLog(`Error during signal shutdown: ${error.message}`, 'error');
      process.exit(1);
    }
  }

  _handleUncaughtException(error, origin) {
    this._safeLog(`UNCAUGHT EXCEPTION (${origin}): ${error.stack || error.message}`, 'error');
    // Core state changes to ERROR
    this._core.setState(SYSTEM_STATES.ERROR);
    
    // In production, an uncaught exception usually means the process state is compromised.
    // Graceful shutdown is attempted, but we exit with failure.
    this._core.shutdown()
      .catch(err => this._safeLog(`Shutdown failed after exception: ${err.message}`, 'error'))
      .finally(() => process.exit(1));
  }

  _handleUnhandledRejection(reason, promise) {
    const msg = reason instanceof Error ? reason.stack : util.inspect(reason);
    this._safeLog(`UNHANDLED PROMISE REJECTION: ${msg}`, 'error');
    
    // Emitting to event bus if available, but NOT crashing the process immediately
    // depending on the node version/config, this might be desired or not.
    if (this._core.hasModule('eventBus')) {
      const eb = this._core.getModule('eventBus');
      if (eb && typeof eb.emit === 'function') {
        eb.emit('core:error:unhandledRejection', { reason, promise });
      }
    }
  }

  /**
   * Fallback logger just in case the main logger module fails or isn't loaded yet.
   * @param {string} message 
   * @param {'info'|'warn'|'error'} level 
   */
  _safeLog(message, level = 'info') {
    try {
      const logger = this._core.getModule('logger');
      if (logger && typeof logger[level] === 'function') {
        logger[level](message);
        return;
      }
    } catch (e) { /* Ignore retrieval errors */ }

    // Fallback to console if core logger isn't available
    const prefix = `[ProcessSignalHandler][${new Date().toISOString()}]`;
    if (level === 'error') console.error(`${prefix} ${message}`);
    else if (level === 'warn') console.warn(`${prefix} ${message}`);
    else console.log(`${prefix} ${message}`);
  }
}

// =============================================================================
// Core Orchestrator
// =============================================================================

/**
 * Main application orchestrator.
 * Follows the Singleton pattern internally, but allows multiple instances
 * through the factory if necessary (e.g., for testing).
 */
class Core extends EventEmitter {
  constructor() {
    super();
    /** @type {CoreState} */
    this._state = SYSTEM_STATES.STOPPED;
    
    this._registry = new ServiceRegistry();
    this._monitor = new SystemMonitor();
    this._signalHandler = new ProcessSignalHandler(this);
    
    this._bootTimeMs = 0;
    this._isBootstrapping = false;
  }

  /**
   * Updates the core state and emits an event.
   * @param {CoreState} newState 
   */
  setState(newState) {
    const oldState = this._state;
    this._state = newState;
    this.emit('stateChange', { oldState, newState });
    
    const logger = this.getModule('logger');
    if (logger && typeof logger.info === 'function' && oldState !== newState) {
      logger.info(`System state changed: ${oldState} -> ${newState}`);
    }
  }

  /**
   * Gets the current core state.
   * @returns {CoreState}
   */
  getState() {
    return this._state;
  }

  // ---------------------------------------------------------------------------
  // Module Management
  // ---------------------------------------------------------------------------

  /**
   * Registers a pre-instantiated module.
   * @param {ModuleInterface} moduleInstance 
   */
  registerModule(moduleInstance) {
    if (this._state === SYSTEM_STATES.RUNNING) {
      this.emit('warn', `Registering module '${moduleInstance.name}' after bootstrap. This may cause inconsistencies.`);
    }
    this._registry.register(moduleInstance);
    return this; // For method chaining
  }

  /**
   * Retrieves a loaded module by name.
   * @param {string} name 
   * @returns {ModuleInterface|null}
   */
  getModule(name) {
    return this._registry.get(name) || null;
  }

  /**
   * Checks if a module is registered.
   * @param {string} name 
   * @returns {boolean}
   */
  hasModule(name) {
    return this._registry.get(name) !== undefined;
  }

  // ---------------------------------------------------------------------------
  // Bootstrap & Initialization
  // ---------------------------------------------------------------------------

  /**
   * Dynamically loads core modules from a specified directory.
   * It scans the directory, requires the files, and registers them.
   * 
   * @param {string} coreDirPath Absolute path to the modules directory
   */
  async autoLoadModules(coreDirPath) {
    try {
      const files = await fsPromises.readdir(coreDirPath);
      for (const file of files) {
        if (!file.endsWith('.js') || file === 'core.js') continue;
        
        const fullPath = path.join(coreDirPath, file);
        
        // eslint-disable-next-line global-require, import/no-dynamic-require
        const exportedModule = require(fullPath);
        
        // Allow modules to export themselves directly or via a factory
        const moduleInstance = typeof exportedModule === 'function' 
          ? exportedModule(this) // Pass core to factory
          : exportedModule;
          
        if (moduleInstance && moduleInstance.name) {
          this.registerModule(moduleInstance);
        }
      }
    } catch (error) {
      throw new ModuleLoadError('AutoLoader', `Failed to scan directory ${coreDirPath}: ${error.message}`);
    }
  }

  /**
   * The main startup sequence.
   * 1. Attaches signal handlers.
   * 2. Iterates over registered modules by priority.
   * 3. Calls `initialize()` on each.
   * 4. Integrates with EventBus if present.
   */
  async bootstrap() {
    if (this._state !== SYSTEM_STATES.STOPPED && this._state !== SYSTEM_STATES.ERROR) {
      throw new BootstrapError(`Cannot bootstrap from state: ${this._state}`);
    }

    this._isBootstrapping = true;
    this.setState(SYSTEM_STATES.STARTING);
    const bootStart = performance.now();

    // Attach OS level protections immediately
    this._signalHandler.attach();

    try {
      const modules = this._registry.getSortedModules();
      
      for (const mod of modules) {
        const modStart = performance.now();
        
        if (typeof mod.initialize === 'function') {
          // Log if possible, otherwise rely on system stdout
          const logger = this.getModule('logger');
          if (logger && typeof logger.debug === 'function') {
            logger.debug(`Initializing module: [${mod.name}] (Priority: ${mod.priority})`);
          } else {
            process.stdout.write(`[Core] Bootstrapping: ${mod.name}...\n`);
          }

          // Execute initialization. Pass `this` (Core context) to the module.
          await Promise.resolve(mod.initialize(this));
        }

        const modDuration = (performance.now() - modStart).toFixed(2);
        
        // Post-initialization special handling for EventBus
        if (mod.name === 'eventBus' && typeof mod.emit === 'function') {
          // Pipe core events into the global event bus
          this.on('stateChange', (data) => mod.emit('core:stateChange', data));
          this.on('error', (err) => mod.emit('core:error', err));
          this.on('warn', (msg) => mod.emit('core:warn', msg));
        }

        const logger = this.getModule('logger');
        if (logger && typeof logger.info === 'function') {
          logger.info(`Module [${mod.name}] initialized in ${modDuration}ms`);
        }
      }

      this._bootTimeMs = performance.now() - bootStart;
      this.setState(SYSTEM_STATES.RUNNING);
      
      const logger = this.getModule('logger');
      if (logger && typeof logger.info === 'function') {
        logger.info(`Core bootstrap completed successfully in ${this._bootTimeMs.toFixed(2)}ms`);
      } else {
        process.stdout.write(`[Core] Bootstrap completed in ${this._bootTimeMs.toFixed(2)}ms\n`);
      }

    } catch (error) {
      this.setState(SYSTEM_STATES.ERROR);
      throw new BootstrapError(error.message, { stack: error.stack });
    } finally {
      this._isBootstrapping = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Shutdown Sequence
  // ---------------------------------------------------------------------------

  /**
   * Graceful shutdown orchestration.
   * Ensures all modules flush their data (like db connections, logs) before exit.
   * @param {number} [timeoutMs=10000] - Force exit if shutdown exceeds this duration
   */
  async shutdown(timeoutMs = 10000) {
    if (this._state === SYSTEM_STATES.STOPPING || this._state === SYSTEM_STATES.STOPPED) {
      return; // Already shutting down or stopped
    }

    this.setState(SYSTEM_STATES.STOPPING);

    const logger = this.getModule('logger');
    const logInfo = (msg) => logger && typeof logger.info === 'function' ? logger.info(msg) : process.stdout.write(`[Core] ${msg}\n`);
    const logError = (msg) => logger && typeof logger.error === 'function' ? logger.error(msg) : process.stderr.write(`[Core] ${msg}\n`);

    logInfo('Initiating graceful shutdown sequence...');

    // Create a timeout promise
    let timeoutHandle;
    const timeoutPromise = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(new ShutdownError(`Shutdown timed out after ${timeoutMs}ms.`));
      }, timeoutMs);
    });

    const shutdownProcess = async () => {
      // Shutdown in reverse priority order (highest priority boots first, shuts down last)
      const modules = this._registry.getReverseSortedModules();
      
      for (const mod of modules) {
        if (typeof mod.shutdown === 'function') {
          logInfo(`Shutting down module: [${mod.name}]`);
          try {
            await Promise.resolve(mod.shutdown(this));
          } catch (modErr) {
            logError(`Error shutting down module [${mod.name}]: ${modErr.message}`);
            // We do not throw here to allow other modules to attempt shutdown
          }
        }
      }

      this._monitor.destroy();
      this._signalHandler.detach();
      this._registry.clear();
      this.setState(SYSTEM_STATES.STOPPED);
      logInfo('Graceful shutdown completed successfully.');
    };

    try {
      await Promise.race([shutdownProcess(), timeoutPromise]);
    } catch (error) {
      logError(error.message);
      this.setState(SYSTEM_STATES.ERROR);
      throw error; // Rethrow to let the signal handler know it failed
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  // ---------------------------------------------------------------------------
  // Telemetry & Diagnostics
  // ---------------------------------------------------------------------------

  /**
   * Aggregates health data from the Core, the OS, and all registered modules.
   * Extremely useful for Kubernetes liveliness/readiness probes or dashboard APIs.
   * @returns {HealthStatus}
   */
  getHealthStatus() {
    const metrics = this._monitor.getMetrics();
    
    // Gather module-specific health checks
    const moduleHealth = {};
    for (const mod of this._registry.getSortedModules()) {
      if (typeof mod.healthCheck === 'function') {
        try {
          moduleHealth[mod.name] = mod.healthCheck();
        } catch (e) {
          moduleHealth[mod.name] = { status: 'ERROR', error: e.message };
        }
      } else {
        moduleHealth[mod.name] = { status: 'OK' }; // Default status if no hook exists
      }
    }

    return {
      state: this._state,
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      bootTimeMs: this._bootTimeMs,
      memory: {
        system: {
          totalMb: (metrics.os.totalMem / 1024 / 1024).toFixed(2),
          freeMb: (metrics.os.freeMem / 1024 / 1024).toFixed(2),
        },
        process: {
          rssMb: (metrics.process.memory.rss / 1024 / 1024).toFixed(2),
          heapUsedMb: (metrics.process.memory.heapUsed / 1024 / 1024).toFixed(2),
          heapTotalMb: (metrics.process.memory.heapTotal / 1024 / 1024).toFixed(2),
        }
      },
      cpu: {
        loadAverage: metrics.os.loadavg,
        cores: metrics.os.cpus,
      },
      eventLoop: metrics.eventLoop,
      modules: moduleHealth
    };
  }
}

// =============================================================================
// Factory & Singleton Export Pattern
// =============================================================================

/**
 * Factory function to create a new, isolated Core instance.
 * Useful for unit testing where global state is undesirable.
 * @returns {Core}
 */
function createCore() {
  return new Core();
}

// Initialize the primary Singleton instance
const defaultCoreInstance = createCore();

// Attach factory and Error classes to the default instance for consumers
defaultCoreInstance.createCore = createCore;
defaultCoreInstance.Errors = {
  CoreSystemError,
  BootstrapError,
  ShutdownError,
  ModuleLoadError
};

// Expose internal classes for advanced overrides
defaultCoreInstance.Classes = {
  Core,
  SystemMonitor,
  ServiceRegistry,
  ProcessSignalHandler
};

/**
 * Exporting the Singleton instance as default.
 * Usage: const core = require('./core'); await core.bootstrap();
 */
module.exports = defaultCoreInstance;
// Auto-start when run directly
if (require.main === module) {
  defaultCoreInstance.bootstrap()
    .then(() => {
      console.log("✅ Jarvis Core başlatıldı.");
    })
    .catch((err) => {
      console.error("❌ Bootstrap hatası:", err);
      process.exit(1);
    });
}

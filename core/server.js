'use strict';

/**
 * @file core/server.js
 * @description Production-grade Zero-Dependency HTTP API Server for Jarvis.
 * @requires node:http
 * @requires node:url
 * @requires node:os
 * @requires node:process
 * @requires node:perf_hooks
 */

const http = require('node:http');
const { URL } = require('node:url');
const os = require('node:os');
const process = require('node:process');
const { performance } = require('node:perf_hooks');

// ==========================================
// 1. CUSTOM ERRORS
// ==========================================

class HTTPError extends Error {
  constructor(statusCode, message, code = 'ERR_HTTP') {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
  }
}

class PayloadTooLargeError extends HTTPError {
  constructor() { super(413, 'Payload Too Large', 'ERR_PAYLOAD_TOO_LARGE'); }
}

class RateLimitExceededError extends HTTPError {
  constructor() { super(429, 'Too Many Requests', 'ERR_RATE_LIMIT'); }
}

class BadRequestError extends HTTPError {
  constructor(msg) { super(400, msg, 'ERR_BAD_REQUEST'); }
}

// ==========================================
// 2. SERVER MODULE
// ==========================================

class Server {
  /**
   * Initializes the Jarvis HTTP API Server.
   * @param {Object} core - The Jarvis Core instance.
   */
  constructor(core) {
    this.core = core;
    
    // Core Modül Entegrasyonları
    this.logger = this.core.getModule('logger');
    this.config = this.core.getModule('config');
    this.ai = this.core.getModule('ai');
    this.memory = this.core.getModule('memory');

    // Sunucu Ayarları
    this.port = this.config?.getSetting?.('server.port') || 3000;
    this.host = this.config?.getSetting?.('server.host') || '0.0.0.0';
    this.maxPayloadSize = 1024 * 1024; // 1 MB sınırı
    
    // Durum ve İstatistik Yönetimi
    this.stats = {
      requestCount: 0,
      errorCount: 0,
      totalResponseTimeMs: 0,
      activeConnections: 0
    };

    // Rate Limiter Deposu (IP -> { count, resetTime })
    this.rateLimits = new Map();

    // Graceful Shutdown için soket takibi
    this.sockets = new Set();
    this.isShuttingDown = false;

    // HTTP Sunucusunu Oluştur
    this.server = http.createServer((req, res) => this._handleRequest(req, res));

    // Keep-Alive ve Timeout Ayarları
    this.server.keepAliveTimeout = 65000; 
    this.server.headersTimeout = 66000;

    this._bindEvents();
  }

  // ==========================================
  // SUNUCU YAŞAM DÖNGÜSÜ
  // ==========================================

  _bindEvents() {
    this.server.on('connection', (socket) => {
      this.stats.activeConnections++;
      this.sockets.add(socket);
      
      socket.on('close', () => {
        this.stats.activeConnections--;
        this.sockets.delete(socket);
      });
    });

    this.server.on('error', (error) => {
      this._log('error', `Server connection error: ${error.message}`);
    });
  }

  /**
   * Sunucuyu dinlemeye başlatır.
   * @returns {Promise<void>}
   */
  listen() {
    return new Promise((resolve, reject) => {
      try {
        this.server.listen(this.port, this.host, () => {
          this._log('info', `Jarvis API Server running at http://${this.host}:${this.port}`);
          resolve();
        });
      } catch (err) {
        this._log('error', `Failed to start server: ${err.message}`);
        reject(err);
      }
    });
  }

  /**
   * Graceful Shutdown (Güvenli Kapanış) mekanizması.
   * @returns {Promise<void>}
   */
  async shutdown() {
    this._log('info', 'Graceful shutdown initiated...');
    this.isShuttingDown = true;

    return new Promise((resolve) => {
      // Idle soketleri hemen kapat, aktifleri bekle
      for (const socket of this.sockets) {
        if (!socket.parser) {
          socket.destroy();
        }
      }

      this.server.close((err) => {
        if (err) {
          this._log('error', `Error during shutdown: ${err.message}`);
        } else {
          this._log('info', 'Server safely shut down.');
        }
        resolve();
      });

      // Timeout: 10 saniye sonra zorla kapat
      setTimeout(() => {
        this._log('warn', 'Force closing remaining connections...');
        for (const socket of this.sockets) {
          socket.destroy();
        }
        resolve();
      }, 10000).unref();
    });
  }

  // ==========================================
  // REQUEST PIPELINE (MIDDLEWARES)
  // ==========================================

  async _handleRequest(req, res) {
    const startTime = performance.now();
    const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;

    // Shutdown Kontrolü
    if (this.isShuttingDown) {
      res.setHeader('Connection', 'close');
      return this._sendError(res, new HTTPError(503, 'Service is shutting down'));
    }

    // Güvenlik ve CORS Header'ları
    this._setSecurityHeaders(res);
    this._setCORSHeaders(res);

    // OPTIONS (Preflight)
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }

    this.stats.requestCount++;

    try {
      // 1. Rate Limiter
      this._enforceRateLimit(clientIp);

      // 2. URL Parse
      const parsedUrl = new URL(req.url, `http://${req.headers.host}`);
      const path = parsedUrl.pathname.replace(/\/$/, '') || '/'; // Trailing slash temizle

      // 3. Routing
      await this._routeRequest(req, res, path, parsedUrl);

    } catch (error) {
      this.stats.errorCount++;
      this._sendError(res, error);
    } finally {
      // 4. Request Logging ve Stat Güncelleme
      const duration = performance.now() - startTime;
      this.stats.totalResponseTimeMs += duration;
      this._logRequest(req, res.statusCode, duration, clientIp);
    }
  }

  // ==========================================
  // ROUTING LOGIC
  // ==========================================

  async _routeRequest(req, res, path, parsedUrl) {
    if (req.method === 'GET') {
      switch (path) {
        case '/':
          return this._sendJSON(res, { message: 'Jarvis Core API is running.' });
        case '/health':
          return this._handleHealthCheck(res);
        case '/stats':
          return this._handleStats(res);
        case '/memory':
          return this._handleMemoryGet(parsedUrl, res);
        default:
          throw new HTTPError(404, 'Endpoint Not Found');
      }
    } 
    
    else if (req.method === 'POST') {
      const body = await this._parseJSONBody(req);
      switch (path) {
        case '/chat':
          return this._handleChat(body, res);
        case '/memory':
          return this._handleMemoryPost(body, res);
        default:
          throw new HTTPError(404, 'Endpoint Not Found');
      }
    }

    else if (req.method === 'DELETE') {
      const body = await this._parseJSONBody(req, false); // Body opsiyonel olabilir
      switch (path) {
        case '/memory':
          return this._handleMemoryDelete(body, parsedUrl, res);
        default:
          throw new HTTPError(404, 'Endpoint Not Found');
      }
    }

    else {
      throw new HTTPError(405, 'Method Not Allowed');
    }
  }

  // ==========================================
  // CONTROLLERS / HANDLERS
  // ==========================================

  _handleHealthCheck(res) {
    const aiHealth = typeof this.ai?.health === 'function' ? this.ai.health() : null;
    
    const cpus = os.cpus();
    const cpuLoad = cpus.map(core => {
      const total = Object.values(core.times).reduce((acc, tv) => acc + tv, 0);
      return Math.round(((total - core.times.idle) / total) * 100);
    });

    const healthData = {
      status: 'UP',
      uptime: process.uptime(),
      version: process.version,
      timestamp: new Date().toISOString(),
      memory: {
        free: os.freemem(),
        total: os.totalmem(),
        process: process.memoryUsage()
      },
      cpu: {
        cores: cpus.length,
        averageLoadPercent: Math.round(cpuLoad.reduce((a, b) => a + b, 0) / cpuLoad.length)
      },
      providers: aiHealth?.providers || [],
      ai_stats: aiHealth || 'offline'
    };

    this._sendJSON(res, healthData);
  }

  _handleStats(res) {
    const avgResponseTime = this.stats.requestCount === 0 
      ? 0 
      : (this.stats.totalResponseTimeMs / this.stats.requestCount).toFixed(2);

    this._sendJSON(res, {
      requestCount: this.stats.requestCount,
      errorCount: this.stats.errorCount,
      activeConnections: this.stats.activeConnections,
      averageResponseTimeMs: parseFloat(avgResponseTime)
    });
  }

  async _handleChat(body, res) {
    if (!this.ai || typeof this.ai.chat !== 'function') {
      throw new HTTPError(503, 'AI Module is not available.');
    }

    const { sessionId, prompt, provider, options } = body;
    
    if (!prompt || typeof prompt !== 'string') {
      throw new BadRequestError('Field "prompt" is required and must be a string.');
    }

    const sId = sessionId || 'api-default-session';
    
    // AI modülüne çağrı
    const response = await this.ai.chat(sId, prompt, { provider, ...options });
    
    this._sendJSON(res, {
      sessionId: sId,
      response: response,
      timestamp: Date.now()
    });
  }

  async _handleMemoryGet(parsedUrl, res) {
    if (!this.memory || typeof this.memory.get !== 'function') {
      throw new HTTPError(503, 'Memory Module is not available.');
    }

    const key = parsedUrl.searchParams.get('key');
    if (!key) throw new BadRequestError('Query parameter "key" is required.');

    const value = await this.memory.get(key);
    this._sendJSON(res, { key, value: value || null });
  }

  async _handleMemoryPost(body, res) {
    if (!this.memory || typeof this.memory.save !== 'function') {
      throw new HTTPError(503, 'Memory Module is not available.');
    }

    const { key, value } = body;
    if (!key) throw new BadRequestError('Field "key" is required.');
    if (value === undefined) throw new BadRequestError('Field "value" is required.');

    await this.memory.save(key, value);
    this._sendJSON(res, { success: true, key });
  }

  async _handleMemoryDelete(body, parsedUrl, res) {
    if (!this.memory || typeof this.memory.delete !== 'function') {
      throw new HTTPError(503, 'Memory Module is not available.');
    }

    const key = (body && body.key) || parsedUrl.searchParams.get('key');
    if (!key) throw new BadRequestError('Field "key" is required in body or query.');

    await this.memory.delete(key);
    this._sendJSON(res, { success: true, key, message: 'Deleted successfully' });
  }

  // ==========================================
  // UTILITIES & HELPERS
  // ==========================================

  /**
   * JSON Payload'ını güvenli bir şekilde buffer'dan okur ve parse eder.
   */
  _parseJSONBody(req, requireBody = true) {
    return new Promise((resolve, reject) => {
      let payload = '';

      req.on('data', (chunk) => {
        payload += chunk.toString();
        // Büyük payload koruması
        if (payload.length > this.maxPayloadSize) {
          req.destroy(); // Bağlantıyı hemen kes
          reject(new PayloadTooLargeError());
        }
      });

      req.on('end', () => {
        if (!payload && !requireBody) return resolve(null);
        if (!payload && requireBody) return reject(new BadRequestError('Empty request body'));

        try {
          const parsed = JSON.parse(payload);
          resolve(parsed);
        } catch (err) {
          reject(new BadRequestError('Invalid JSON payload'));
        }
      });

      req.on('error', (err) => reject(new HTTPError(500, err.message)));
    });
  }

  _enforceRateLimit(ip) {
    const LIMIT = 100; // Dakikada 100 istek
    const WINDOW_MS = 60000;
    const now = Date.now();

    const record = this.rateLimits.get(ip) || { count: 0, resetTime: now + WINDOW_MS };

    if (now > record.resetTime) {
      record.count = 1;
      record.resetTime = now + WINDOW_MS;
    } else {
      record.count++;
    }

    this.rateLimits.set(ip, record);

    // Çöp Toplayıcı (Basit cleanup)
    if (this.rateLimits.size > 10000) this.rateLimits.clear(); // OOM koruması

    if (record.count > LIMIT) {
      throw new RateLimitExceededError();
    }
  }

  _setSecurityHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    res.setHeader('Content-Security-Policy', "default-src 'self'");
    res.setHeader('Server', 'Jarvis-Core/1.0');
  }

  _setCORSHeaders(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }

  _sendJSON(res, data, statusCode = 200) {
    if (res.headersSent) return;
    const payload = JSON.stringify(data);
    res.writeHead(statusCode, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(payload)
    });
    res.end(payload);
  }

  _sendError(res, error) {
    const statusCode = error.statusCode || 500;
    const message = error.message || 'Internal Server Error';
    const code = error.code || 'ERR_INTERNAL';

    this._sendJSON(res, { error: { code, message } }, statusCode);
  }

  _logRequest(req, statusCode, durationMs, ip) {
    const method = req.method;
    const url = req.url;
    const dur = Math.round(durationMs);
    
    const logLine = `${ip} - ${method} ${url} - ${statusCode} - ${dur}ms`;
    
    if (statusCode >= 500) {
      this._log('error', logLine);
    } else if (statusCode >= 400) {
      this._log('warn', logLine);
    } else {
      this._log('info', logLine);
    }
  }

  _log(level, message) {
    if (this.logger && typeof this.logger[level] === 'function') {
      this.logger[level](`[Server] ${message}`);
    } else {
      const color = level === 'error' ? '\x1b[31m' : level === 'warn' ? '\x1b[33m' : '\x1b[32m';
      console.log(`${color}[Server]\x1b[0m ${message}`);
    }
  }
}

module.exports = Server;

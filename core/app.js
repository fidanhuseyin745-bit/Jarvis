'use strict';

/**
 * Jarvis - Ana Giriş Noktası (app.js)
 * Mevcut Singleton ve Class export mimarisine %100 uyumlu.
 */

// --- 1. Singleton Export Edilen Modüller ---
const core = require('./core');
const logger = require('./logger.module');
const config = require('./config.module');
const memory = require('./memory.module');
 const ai = require('./ai');     
 const moduleManager = require('./moduleManager.module');

const Server = require('./server');
const Assistant = require('./assistant');

async function bootstrap() {
  try {
    // Logger'ı başlatıp ilk mesajı verelim
    if (typeof logger.info === 'function') {
      logger.info('Jarvis System: Başlatma dizisi devrede...');
    }

    // Singleton nesneleri Core'a kaydet (Mevcut yapıya göre)
    if (typeof core.registerModule === 'function') {
      console.log("1-config");
core.registerModule(config);

console.log("2-logger");
core.registerModule(logger);

console.log("3-memory");
core.registerModule(memory);

console.log("4-ai");
core.registerModule(ai);

console.log("5-moduleManager");
core.registerModule(moduleManager);
}
    // Sistemin genel hazırlığı
    if (typeof core.initAll === 'function') {
      await core.initAll();
    }
await ai.initialize(core);
    // Class tabanlı servisleri başlat (Core referansını enjekte ederek)
    const server = new Server(core);
    const assistant = new Assistant(core);

    // Sunucu ve terminal arayüzünü eşzamanlı olarak ayağa kaldır
    await Promise.all([
      server.listen(),
      assistant.start()
    ]);

    if (typeof logger.info === 'function') {
      logger.info('Jarvis System: Tüm servisler başarıyla çalışıyor.');
    }

  } catch (err) {
    console.error('\x1b[31m[CRITICAL] Sistem başlatılamadı:\x1b[0m', err);
    process.exit(1);
  }
}

// Global Hata Yakalayıcılar (Sistemin tamamen çökmesini engeller)
process.on('uncaughtException', (err) => {
  console.error('\x1b[31m[UNCAUGHT EXCEPTION]\x1b[0m', err);
});

process.on('unhandledRejection', (err) => {
  console.error('\x1b[31m[UNHANDLED REJECTION]\x1b[0m', err);
});

// Jarvis'i Başlat
bootstrap();

'use strict';

const core = require('./core/core');
const ai = require('./core/ai');
const logger = require('./core/logger');

(async () => {
  try {
    logger.info("🚀 Jarvis başlatıldı");

    // Core'u başlat
    await core.bootstrap();

    // AI modülünü Core'a bağla
    await ai.initialize(core);

    // Test mesajı
    const res = await ai.chat(
      "terminal-session",
      "Selam Jarvis, çalışıyor musun?"
    );

    console.log("\n🤖 JARVIS:");
    console.log(res);

  } catch (err) {
    console.error("❌ Hata:", err);
  }
})();

'use strict';

class Parser {

  parse(task) {

    const text = task.toLowerCase();

    // Proje
    if (text.includes('proje'))
      return 'proje oluştur ai-project';

    // Klasör
    if (text.includes('klasör'))
      return 'klasör oluştur src';

    // package.json
    if (text.includes('package'))
      return 'çalıştır npm init -y';

    // Express
    if (text.includes('express'))
      return 'çalıştır npm install express';

    // MongoDB
    if (
      text.includes('mongodb') ||
      text.includes('mongoose')
    )
      return 'çalıştır npm install mongoose';

    // Cors
    if (text.includes('cors'))
      return 'çalıştır npm install cors';

    // Dotenv
    if (text.includes('dotenv'))
      return 'çalıştır npm install dotenv';

    // Index
    if (text.includes('index.js'))
      return 'oluştur index.js express server';

    // Server
    if (text.includes('server'))
      return 'oluştur server.js express server';

    // Router
    if (text.includes('router'))
      return 'oluştur routes.js express router';

    // Controller
    if (text.includes('controller'))
      return 'oluştur controller.js express controller';

    // Model
    if (text.includes('model'))
      return 'oluştur model.js mongoose model';

    return null;

  }

}

module.exports = Parser;

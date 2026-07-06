'use strict';

class Planner {

  constructor(core) {
    this.core = core;
    this.ai = core.getModule('ai');
  }

  async plan(task) {

    const prompt = `
Sen Jarvis Developer Planner'sın.

Amacın araştırma yapmak değil, işi YAPTIRMAK.

Kurallar:

- "Araştır", "incele", "öğren", "bilgi edin" gibi adımlar YAZMA.
- Sadece uygulanabilir görevler üret.
- Her satır tek görev olsun.
- Maksimum 10 görev üret.
- Şu araçları kullanabileceğini varsay:

proje oluştur
klasör oluştur
çalıştır
oluştur

Örnek:

Görev:
Express Todo API

Çıktı:

Proje oluştur todo-api
Çalıştır npm init -y
Çalıştır npm install express
Oluştur package.json
Oluştur index.js express server
Oluştur routes/todo.js
Oluştur controllers/todoController.js
Çalıştır node index.js

Şimdi görev:

${task}
`;

    const result = await this.ai.chat(
      'planner-agent',
      prompt
    );

    return result
      .split('\n')
      .map(x => x.trim())
      .filter(Boolean);

  }

}

module.exports = Planner;

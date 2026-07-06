'use strict';

const { execFile } = require('child_process');
const { promisify } = require('util');

const exec = promisify(execFile);

class OllamaProvider {
  constructor() {
    this.name = 'ollama';
    this.binary = '/data/data/com.termux/files/home/Jarvis/llama.cpp/build/bin/llama-cli';
    this.model = '/data/data/com.termux/files/home/Jarvis/models/google_gemma-3-1b-it-Q4_K_M.gguf';
  }

  async generate(messages) {
  const prompt = messages
    .map(m => `${m.role}: ${m.content}`)
    .join('\n');

  const response = await fetch('http://127.0.0.1:8080/completion', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
  body: JSON.stringify({
  prompt: `<start_of_turn>user
${prompt}
<end_of_turn>
<start_of_turn>model
`,
  n_predict: 80,
  temperature: 0.4,
  top_k: 20,
  top_p: 0.9,
  repeat_penalty: 1.15,
  stop: ["<end_of_turn>"]
})
});
  const data = await response.json();

  return {
    text: data.content.trim()
  };
}

}
module.exports = OllamaProvider;

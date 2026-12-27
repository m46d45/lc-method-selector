import { defineConfig } from 'vite';
import aiAssistHandler from './api/ai-assist.js';

function attachAiAssistMiddleware(server) {
  server.middlewares.use('/api/ai-assist', async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const rawBody = Buffer.concat(chunks).toString('utf8');
    let parsedBody = {};
    if (rawBody) {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, code: 'invalid_json', message: 'Format JSON tidak valid.' }));
        return;
      }
    }
    req.body = parsedBody;
    const wrappedRes = {
      statusCode: 200,
      setHeader(name, value) {
        res.setHeader(name, value);
        return this;
      },
      status(code) {
        this.statusCode = code;
        res.statusCode = code;
        return this;
      },
      json(payload) {
        res.statusCode = this.statusCode;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(payload));
        return this;
      }
    };
    await aiAssistHandler(req, wrappedRes);
  });
}

function localApiMiddleware() {
  return {
    name: 'local-ai-assist-api',
    configureServer(server) {
      attachAiAssistMiddleware(server);
    },
    configurePreviewServer(server) {
      attachAiAssistMiddleware(server);
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [localApiMiddleware()],
  server: {
    host: '127.0.0.1',
    port: 5173
  },
  preview: {
    host: '127.0.0.1',
    port: 4173
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false
  }
});

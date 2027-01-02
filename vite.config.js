import { defineConfig } from 'vite';
import aiAssistHandler from './api/ai-assist.js';

export const MAX_LOCAL_BODY_BYTES = 64 * 1024;

export function createAiAssistMiddleware(handlerFn = aiAssistHandler) {
  return async (req, res) => {
    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of req) {
      totalBytes += chunk.length;
      if (totalBytes > MAX_LOCAL_BODY_BYTES) {
        res.statusCode = 413;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, code: 'payload_too_large', message: 'Ukuran payload melebihi batas.' }));
        return;
      }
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
    await handlerFn(req, wrappedRes);
  };
}

export function attachAiAssistMiddleware(server) {
  server.middlewares.use('/api/ai-assist', createAiAssistMiddleware());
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

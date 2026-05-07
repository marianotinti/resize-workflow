import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { handleComposerGenerateRequest } from './composerServer';

export interface ComposerHttpResponse {
  statusCode: number;
  body: unknown;
}

export type ComposerHandler = (body: unknown) => Promise<ComposerHttpResponse>;

export interface ComposerHttpHandlerOptions {
  maxBodyBytes?: number;
  composerHandler?: ComposerHandler;
}

export type ComposerFetchHandler = (request: Request) => Promise<{ statusCode: number; body: string; headers: Record<string, string> }>;

const DEFAULT_MAX_BODY_BYTES = 10 * 1024 * 1024;

export const createComposerHttpHandler = (options: ComposerHttpHandlerOptions = {}): ComposerFetchHandler => {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const composerHandler = options.composerHandler ?? handleComposerGenerateRequest;

  return async (request: Request) => {
    const url = new URL(request.url);
    if (url.pathname !== '/composer/generate') {
      return jsonResponse(404, { error: { code: 'not_found', message: 'Route not found.' } });
    }
    if (request.method !== 'POST') {
      return jsonResponse(405, { error: { code: 'method_not_allowed', message: 'Use POST for /composer/generate.' } });
    }

    const bodyText = await request.text();
    if (Buffer.byteLength(bodyText, 'utf8') > maxBodyBytes) {
      return jsonResponse(413, { error: { code: 'payload_too_large', message: 'Composer payload exceeds configured limit.' } });
    }

    let body: unknown;
    try {
      body = bodyText.trim() ? JSON.parse(bodyText) : {};
    } catch {
      return jsonResponse(400, { error: { code: 'invalid_json', message: 'Request body must be valid JSON.' } });
    }

    const response = await composerHandler(body);
    return jsonResponse(response.statusCode, response.body);
  };
};

export const startComposerHttpServer = (options: ComposerHttpHandlerOptions & { port?: number } = {}) => {
  const handler = createComposerHttpHandler(options);
  const server = createServer(async (request, response) => {
    try {
      const result = await handler(await toWebRequest(request));
      writeNodeResponse(response, result.statusCode, result.headers, result.body);
    } catch (error) {
      writeNodeResponse(
        response,
        500,
        { 'content-type': 'application/json' },
        JSON.stringify({
          error: {
            code: 'composer_http_error',
            message: error instanceof Error ? error.message : 'Unknown HTTP server error.',
          },
        }),
      );
    }
  });

  server.listen(options.port ?? Number(process.env.COMPOSER_PORT ?? 8787));
  return server;
};

const jsonResponse = (statusCode: number, body: unknown) => ({
  statusCode,
  body: JSON.stringify(body),
  headers: { 'content-type': 'application/json' },
});

const toWebRequest = async (request: IncomingMessage): Promise<Request> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return new Request(`http://${request.headers.host ?? 'localhost'}${request.url ?? '/'}`, {
    method: request.method,
    headers: request.headers as Record<string, string>,
    body: ['GET', 'HEAD'].includes(request.method ?? 'GET') ? undefined : Buffer.concat(chunks),
  });
};

const writeNodeResponse = (
  response: ServerResponse,
  statusCode: number,
  headers: Record<string, string>,
  body: string,
): void => {
  response.writeHead(statusCode, headers);
  response.end(body);
};

if (import.meta.url === `file://${process.argv[1]}`) {
  startComposerHttpServer();
}

import type { ServerResponse } from 'node:http';
import { once } from 'node:events';
import type { Runtime } from './http-support.js';

export function streamSse<T>(
  response: ServerResponse,
  watch: {
    readonly value: T;
    start(
      listener: (
        call:
          | { readonly kind: 'value'; readonly value: T; readonly retired?: boolean }
          | { readonly kind: 'failed'; readonly error: unknown },
      ) => Promise<void>,
    ): void;
    stop(): Promise<unknown>;
    readonly closed: Promise<unknown>;
  },
) {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  response.write(`data: ${JSON.stringify(watch.value)}\n\n`);
  const heartbeat = setInterval(() => response.write(': keepalive\n\n'), 15000);
  response.on('close', () => {
    clearInterval(heartbeat);
    void watch.stop();
  });
  watch.start(async (call) => {
    if (call.kind !== 'value' || call.retired) return;
    if (!response.destroyed && !response.write(`data: ${JSON.stringify(call.value)}\n\n`))
      await Promise.race([once(response, 'drain'), once(response, 'close')]);
  });
  void watch.closed.then(() => {
    clearInterval(heartbeat);
    response.end();
  });
}

export function streamPublishedSse(
  response: ServerResponse,
  stream: Awaited<ReturnType<Runtime['streamPublished']>>,
) {
  response.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  const isTerminal = (status: string) =>
    status === 'completed' || status === 'failed' || status === 'aborted';
  response.write(`data: ${JSON.stringify(stream.initial)}\n\n`);
  if (isTerminal(stream.initial.status)) {
    void stream.watch.stop();
    response.end();
    return;
  }
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    void stream.watch.stop();
    if (!response.destroyed) response.end();
  };
  const heartbeat = setInterval(() => {
    if (!response.destroyed) response.write(': keepalive\n\n');
  }, 15000);
  response.on('close', finish);
  stream.watch.start(async (call) => {
    if (call.kind !== 'value' || call.retired || closed || response.destroyed) return;
    const payload = stream.format(call.value);
    if (!response.write(`data: ${JSON.stringify(payload)}\n\n`)) {
      await Promise.race([once(response, 'drain'), once(response, 'close')]);
    }
    if (isTerminal(payload.status)) finish();
  });
  void stream.watch.closed.then(finish);
}

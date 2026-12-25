export function createMemoryGateway(options?: { token?: string; failing?: boolean }): {
  server: import('node:http').Server;
  requests: { path: string; body: Record<string, unknown>; auth: string }[];
  events: Record<string, unknown>[];
  facts: Map<string, string[]>;
  setFailing(value: boolean): void;
  listen(port?: number): Promise<string>;
  close(): Promise<void>;
};

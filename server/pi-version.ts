import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** Version of the installed `@earendil-works/pi-durable` package. */
export const PI_DURABLE_VERSION: string = (
  require('@earendil-works/pi-durable/package.json') as { version: string }
).version;

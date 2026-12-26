import { RUN_INPUT_CHARS } from '../../shared/limits.js';
import type { PublishedEndpoint } from '../../shared/workflow.js';

function publishedPaths(endpoints: PublishedEndpoint[]) {
  const paths: Record<string, unknown> = {
    '/api/published/mcp': {
      post: {
        summary: 'Streamable HTTP MCP server exposing all accessible published workflows',
        operationId: 'mcp_catalog',
        responses: {
          '200': { description: 'JSON-RPC 2.0 MCP response' },
          '202': { description: 'JSON-RPC notification accepted' },
        },
      },
    },
  };
  for (const ep of endpoints) {
    const security = ep.requireAuth ? [{ bearerAuth: [] }] : [];
    paths[`/api/published/${ep.slug}/mcp`] = {
      post: {
        summary: `Streamable HTTP MCP server for "${ep.title}"`,
        operationId: `mcp_${ep.slug}`,
        security,
        responses: {
          '200': { description: 'JSON-RPC 2.0 MCP response' },
          '202': { description: 'JSON-RPC notification accepted' },
          '401': {
            description: 'Unauthorized (missing or invalid Bearer token)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    };
    paths[`/api/published/${ep.slug}/run`] = {
      post: {
        summary: `Run published workflow "${ep.title}"`,
        operationId: `run_${ep.slug}`,
        security,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/PublishedRunRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'Synchronous execution completed',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PublishedRunResponse' } },
            },
          },
          '202': {
            description: 'Asynchronous execution accepted',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PublishedRunResponse' } },
            },
          },
          '401': {
            description: 'Unauthorized (missing or invalid Bearer token)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '409': {
            description: 'Idempotency conflict on requestId',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '422': {
            description: 'Workflow validation or configuration error',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    };
    paths[`/api/published/${ep.slug}/stream`] = {
      post: {
        summary: `Stream Server-Sent Events for "${ep.title}"`,
        operationId: `stream_${ep.slug}`,
        security,
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/PublishedRunRequest' },
            },
          },
        },
        responses: {
          '200': {
            description: 'SSE stream of PublishedRunResponse frames',
            content: { 'text/event-stream': { schema: { type: 'string' } } },
          },
          '401': {
            description: 'Unauthorized (missing or invalid Bearer token)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    };
    paths[`/api/published/${ep.slug}/runs/{runId}`] = {
      get: {
        summary: `Get published workflow run status for "${ep.title}"`,
        operationId: `getRun_${ep.slug}`,
        security,
        parameters: [
          {
            name: 'runId',
            in: 'path',
            required: true,
            schema: { type: 'string' },
          },
        ],
        responses: {
          '200': {
            description: 'Current run state',
            content: {
              'application/json': { schema: { $ref: '#/components/schemas/PublishedRunResponse' } },
            },
          },
          '401': {
            description: 'Unauthorized (missing or invalid Bearer token)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
          '404': {
            description: 'Run not found for this endpoint',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
          },
        },
      },
    };
  }
  return paths;
}

export function publishedOpenApiSpec(
  serverOrigin: string,
  endpoints: PublishedEndpoint[],
): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'Weltsicht Published Workflows API',
      version: '0.9.0',
      description: 'Локальный HTTP API и Streamable HTTP MCP опубликованных графов Weltsicht.',
    },
    servers: [{ url: serverOrigin }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
        },
      },
      schemas: {
        PublishedRunRequest: {
          type: 'object',
          required: ['input'],
          properties: {
            input: { type: 'string', maxLength: RUN_INPUT_CHARS },
            requestId: { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,100}$' },
            async: { type: 'boolean', default: false },
          },
        },
        PublishedRunStepSummary: {
          type: 'object',
          required: ['id', 'nodeId', 'label', 'type', 'status', 'output'],
          properties: {
            id: { type: 'string' },
            nodeId: { type: 'string' },
            label: { type: 'string' },
            type: { type: 'string' },
            status: { type: 'string' },
            iteration: { type: 'integer' },
            output: { type: 'string' },
            error: { type: 'string' },
          },
        },
        PublishedRunResponse: {
          type: 'object',
          required: ['slug', 'runId', 'workflowId', 'revision', 'status', 'output', 'steps'],
          properties: {
            slug: { type: 'string' },
            runId: { type: 'string' },
            workflowId: { type: 'string' },
            revision: { type: 'integer' },
            status: { type: 'string', enum: ['running', 'waiting', 'completed', 'failed', 'aborted'] },
            output: { type: 'string' },
            error: { type: 'string' },
            steps: {
              type: 'array',
              items: { $ref: '#/components/schemas/PublishedRunStepSummary' },
            },
          },
        },
        ErrorResponse: {
          type: 'object',
          required: ['error'],
          properties: {
            error: { type: 'string' },
          },
        },
      },
    },
    paths: publishedPaths(endpoints.filter((ep) => ep.enabled)),
  };
}

import type { CachePolicy, GetPolicy, RegistryEndpoint } from "@opencall/types";
import { SPEC_VERSION } from "@opencall/server";
import { z } from "zod";
import {
  CreateTodoArgsSchema,
  GetTodoArgsSchema,
  ListTodosArgsSchema,
  UpdateTodoArgsSchema,
  DeleteTodoArgsSchema,
  CompleteTodoArgsSchema,
  ExportTodosArgsSchema,
  ExportTodosResultSchema,
  GenerateReportArgsSchema,
  GenerateReportResultSchema,
  SearchTodosArgsSchema,
  SimulateErrorArgsSchema,
  SimulateErrorResultSchema,
  AttachTodoArgsSchema,
  AttachTodoResultSchema,
  WatchTodosArgsSchema,
  WatchTodosFrameSchema,
  TodoSchema,
  ListTodosResultSchema,
  DeleteTodoResultSchema,
} from "./schemas";

function toJsonSchema(zodSchema: z.ZodType) {
  const { $schema: _, ...schema } = z.toJSONSchema(zodSchema, { io: "input" });
  return schema as Record<string, unknown>;
}

export interface RegistryOperation {
  op: string;
  description: string;
  argsSchema: Record<string, unknown>;
  resultSchema: Record<string, unknown>;
  sideEffecting: boolean;
  idempotencyRequired: boolean;
  executionModel: string;
  authScopes: string[];
  deprecated?: boolean;
  sunset?: string;
  replacement?: string;
  mediaSchema?: Record<string, unknown>;
  supportedTransports?: string[];
  supportedEncodings?: string[];
  frameSchema?: Record<string, unknown>;
  ttlSeconds?: number;
  cache?: CachePolicy;
  get?: GetPolicy;
}

export interface Registry {
  callVersion: string;
  endpoints: RegistryEndpoint[];
  operations: RegistryOperation[];
}

export function buildRegistry(): Registry {
  return {
    callVersion: SPEC_VERSION,
    endpoints: ["rpc", "path"],
    operations: [
      {
        op: "todos.create:v1",
        description: "Create a new todo item",
        argsSchema: toJsonSchema(CreateTodoArgsSchema),
        resultSchema: toJsonSchema(TodoSchema),
        sideEffecting: true,
        idempotencyRequired: true,
        executionModel: "sync",
        authScopes: ["todos:write"],
      },
      {
        op: "todos.get:v1",
        description: "Get a todo item by ID",
        argsSchema: toJsonSchema(GetTodoArgsSchema),
        resultSchema: toJsonSchema(TodoSchema),
        sideEffecting: false,
        idempotencyRequired: false,
        executionModel: "sync",
        authScopes: ["todos:read"],
        cache: { enabled: true, ttl: 60, scope: "private" },
        get: { path: ["id"] },
      },
      {
        op: "todos.list:v1",
        description: "List todo items with optional filters and pagination",
        argsSchema: toJsonSchema(ListTodosArgsSchema),
        resultSchema: toJsonSchema(ListTodosResultSchema),
        sideEffecting: false,
        idempotencyRequired: false,
        executionModel: "sync",
        authScopes: ["todos:read"],
      },
      {
        op: "todos.update:v1",
        description: "Update a todo item",
        argsSchema: toJsonSchema(UpdateTodoArgsSchema),
        resultSchema: toJsonSchema(TodoSchema),
        sideEffecting: true,
        idempotencyRequired: true,
        executionModel: "sync",
        authScopes: ["todos:write"],
      },
      {
        op: "todos.delete:v1",
        description: "Delete a todo item",
        argsSchema: toJsonSchema(DeleteTodoArgsSchema),
        resultSchema: toJsonSchema(DeleteTodoResultSchema),
        sideEffecting: true,
        idempotencyRequired: true,
        executionModel: "sync",
        authScopes: ["todos:write"],
      },
      {
        op: "todos.complete:v1",
        description: "Mark a todo item as complete",
        argsSchema: toJsonSchema(CompleteTodoArgsSchema),
        resultSchema: toJsonSchema(TodoSchema),
        sideEffecting: true,
        idempotencyRequired: true,
        executionModel: "sync",
        authScopes: ["todos:write"],
      },
      {
        op: "todos.export:v1",
        description: "Export all todos in CSV or JSON format",
        argsSchema: toJsonSchema(ExportTodosArgsSchema),
        resultSchema: toJsonSchema(ExportTodosResultSchema),
        sideEffecting: false,
        idempotencyRequired: false,
        executionModel: "async",
        authScopes: ["todos:read"],
      },
      {
        op: "reports.generate:v1",
        description: "Generate a summary report of todos",
        argsSchema: toJsonSchema(GenerateReportArgsSchema),
        resultSchema: toJsonSchema(GenerateReportResultSchema),
        sideEffecting: false,
        idempotencyRequired: false,
        executionModel: "async",
        authScopes: ["reports:read"],
      },
      {
        op: "todos.search:v1",
        description: "Search todos by query (deprecated, use todos.list:v1 with label filter)",
        argsSchema: toJsonSchema(SearchTodosArgsSchema),
        resultSchema: toJsonSchema(ListTodosResultSchema),
        sideEffecting: false,
        idempotencyRequired: false,
        executionModel: "sync",
        authScopes: ["todos:read"],
        deprecated: true,
        sunset: "2025-01-01",
        replacement: "todos.list:v1",
      },
      {
        op: "debug.simulateError:v1",
        description: "Simulate a server error for testing (test-only)",
        argsSchema: toJsonSchema(SimulateErrorArgsSchema),
        resultSchema: toJsonSchema(SimulateErrorResultSchema),
        sideEffecting: false,
        idempotencyRequired: false,
        executionModel: "sync",
        authScopes: [],
      },
      {
        op: "todos.watch:v1",
        description: "Watch for changes to todo items via WebSocket stream",
        argsSchema: toJsonSchema(WatchTodosArgsSchema),
        resultSchema: toJsonSchema(WatchTodosFrameSchema),
        sideEffecting: false,
        idempotencyRequired: false,
        executionModel: "stream",
        authScopes: ["todos:read"],
        supportedTransports: ["wss"],
        supportedEncodings: ["json"],
        frameSchema: toJsonSchema(WatchTodosFrameSchema),
        ttlSeconds: 3600,
      },
      {
        op: "todos.attach:v1",
        description: "Attach a file to a todo item",
        argsSchema: toJsonSchema(AttachTodoArgsSchema),
        resultSchema: toJsonSchema(AttachTodoResultSchema),
        sideEffecting: true,
        idempotencyRequired: true,
        executionModel: "sync",
        authScopes: ["todos:write"],
        mediaSchema: {
          name: "file",
          required: false,
          acceptedTypes: ["image/png", "image/jpeg", "application/pdf", "text/plain"],
          maxBytes: 10485760,
        },
      },
    ],
  };
}

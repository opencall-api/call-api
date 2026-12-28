"""
Operation registry builder for the OpenCALL Todo API.
JSON Schema definitions match the exact output of zod-to-json-schema.
"""

from __future__ import annotations

# ---------------------------------------------------------------------------
# Shared sub-schemas
# ---------------------------------------------------------------------------

_TODO_SCHEMA = {
    "type": "object",
    "properties": {
        "id": {"type": "string"},
        "title": {"type": "string"},
        "description": {"type": "string"},
        "dueDate": {"type": "string"},
        "labels": {"type": "array", "items": {"type": "string"}},
        "completed": {"type": "boolean"},
        "completedAt": {"type": ["string", "null"]},
        "createdAt": {"type": "string"},
        "updatedAt": {"type": "string"},
        "attachmentId": {"type": "string"},
        "location": {
            "type": "object",
            "properties": {
                "uri": {"type": "string"},
                "auth": {
                    "type": "object",
                    "properties": {
                        "credentialType": {"type": "string"},
                        "credential": {"type": "string"},
                        "expiresAt": {"type": "integer"},
                    },
                    "required": ["credentialType", "credential"],
                },
            },
            "required": ["uri"],
            "additionalProperties": False,
        },
    },
    "required": ["id", "title", "completed", "createdAt", "updatedAt"],
    "additionalProperties": False,
}

_LIST_TODOS_RESULT_SCHEMA = {
    "type": "object",
    "properties": {
        "items": {
            "type": "array",
            "items": _TODO_SCHEMA,
        },
        "cursor": {"type": ["string", "null"]},
        "total": {"type": "integer"},
    },
    "required": ["items", "cursor", "total"],
    "additionalProperties": False,
}

_WATCH_TODOS_FRAME_SCHEMA = {
    "type": "object",
    "properties": {
        "event": {
            "type": "string",
            "enum": ["created", "updated", "deleted", "completed"],
        },
        "todo": _TODO_SCHEMA,
        "todoId": {"type": "string"},
        "timestamp": {"type": "string"},
    },
    "required": ["event", "timestamp"],
    "additionalProperties": False,
}


# ---------------------------------------------------------------------------
# Builder
# ---------------------------------------------------------------------------

def build_registry() -> dict:
    return {
        "callVersion": "2026-12-28",
        "endpoints": ["rpc", "path"],
        "operations": [
            {
                "op": "todos.create:v1",
                "description": "Create a new todo item",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "title": {"type": "string"},
                        "description": {"type": "string"},
                        "dueDate": {"type": "string"},
                        "labels": {"type": "array", "items": {"type": "string"}},
                    },
                    "required": ["title"],
                    "additionalProperties": False,
                },
                "resultSchema": _TODO_SCHEMA,
                "sideEffecting": True,
                "idempotencyRequired": True,
                "executionModel": "sync",
                "authScopes": ["todos:write"],
            },
            {
                "op": "todos.get:v1",
                "description": "Get a todo item by ID",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                    },
                    "required": ["id"],
                    "additionalProperties": False,
                },
                "resultSchema": _TODO_SCHEMA,
                "sideEffecting": False,
                "idempotencyRequired": False,
                "executionModel": "sync",
                "authScopes": ["todos:read"],
                "cache": {"enabled": True, "ttl": 60, "scope": "private"},
                "get": {"path": ["id"]},
            },
            {
                "op": "todos.list:v1",
                "description": "List todo items with optional filters and pagination",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "cursor": {"type": "string"},
                        "limit": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 100,
                            "default": 20,
                        },
                        "completed": {"type": "boolean"},
                        "label": {"type": "string"},
                    },
                    "additionalProperties": False,
                },
                "resultSchema": _LIST_TODOS_RESULT_SCHEMA,
                "sideEffecting": False,
                "idempotencyRequired": False,
                "executionModel": "sync",
                "authScopes": ["todos:read"],
            },
            {
                "op": "todos.update:v1",
                "description": "Update a todo item",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                        "title": {"type": "string"},
                        "description": {"type": "string"},
                        "dueDate": {"type": "string"},
                        "labels": {"type": "array", "items": {"type": "string"}},
                        "completed": {"type": "boolean"},
                    },
                    "required": ["id"],
                    "additionalProperties": False,
                },
                "resultSchema": _TODO_SCHEMA,
                "sideEffecting": True,
                "idempotencyRequired": True,
                "executionModel": "sync",
                "authScopes": ["todos:write"],
            },
            {
                "op": "todos.delete:v1",
                "description": "Delete a todo item",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                    },
                    "required": ["id"],
                    "additionalProperties": False,
                },
                "resultSchema": {
                    "type": "object",
                    "properties": {
                        "deleted": {"type": "boolean"},
                    },
                    "required": ["deleted"],
                    "additionalProperties": False,
                },
                "sideEffecting": True,
                "idempotencyRequired": True,
                "executionModel": "sync",
                "authScopes": ["todos:write"],
            },
            {
                "op": "todos.complete:v1",
                "description": "Mark a todo item as complete",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                    },
                    "required": ["id"],
                    "additionalProperties": False,
                },
                "resultSchema": _TODO_SCHEMA,
                "sideEffecting": True,
                "idempotencyRequired": True,
                "executionModel": "sync",
                "authScopes": ["todos:write"],
            },
            {
                "op": "todos.export:v1",
                "description": "Export all todos in CSV or JSON format",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "format": {
                            "type": "string",
                            "enum": ["csv", "json"],
                            "default": "csv",
                        },
                    },
                    "additionalProperties": False,
                },
                "resultSchema": {
                    "type": "object",
                    "properties": {
                        "format": {"type": "string"},
                        "data": {"type": "string"},
                        "count": {"type": "integer"},
                    },
                    "required": ["format", "data", "count"],
                    "additionalProperties": False,
                },
                "sideEffecting": False,
                "idempotencyRequired": False,
                "executionModel": "async",
                "authScopes": ["todos:read"],
            },
            {
                "op": "reports.generate:v1",
                "description": "Generate a summary report of todos",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "type": {
                            "type": "string",
                            "enum": ["summary", "detailed"],
                            "default": "summary",
                        },
                    },
                    "additionalProperties": False,
                },
                "resultSchema": {
                    "type": "object",
                    "properties": {
                        "type": {"type": "string"},
                        "totalTodos": {"type": "integer"},
                        "completedTodos": {"type": "integer"},
                        "pendingTodos": {"type": "integer"},
                        "generatedAt": {"type": "string"},
                    },
                    "required": ["type", "totalTodos", "completedTodos", "pendingTodos", "generatedAt"],
                    "additionalProperties": False,
                },
                "sideEffecting": False,
                "idempotencyRequired": False,
                "executionModel": "async",
                "authScopes": ["reports:read"],
            },
            {
                "op": "todos.search:v1",
                "description": "Search todos by query (deprecated, use todos.list:v1 with label filter)",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "query": {"type": "string"},
                        "limit": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 100,
                            "default": 20,
                        },
                    },
                    "required": ["query"],
                    "additionalProperties": False,
                },
                "resultSchema": _LIST_TODOS_RESULT_SCHEMA,
                "sideEffecting": False,
                "idempotencyRequired": False,
                "executionModel": "sync",
                "authScopes": ["todos:read"],
                "deprecated": True,
                "sunset": "2025-01-01",
                "replacement": "todos.list:v1",
            },
            {
                "op": "debug.simulateError:v1",
                "description": "Simulate a server error for testing (test-only)",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "statusCode": {"type": "integer"},
                        "code": {"type": "string", "default": "SIMULATED_ERROR"},
                        "message": {"type": "string", "default": "Simulated error for testing"},
                    },
                    "required": ["statusCode"],
                    "additionalProperties": False,
                },
                "resultSchema": {
                    "type": "object",
                    "properties": {
                        "simulated": {"type": "boolean"},
                    },
                    "required": ["simulated"],
                    "additionalProperties": False,
                },
                "sideEffecting": False,
                "idempotencyRequired": False,
                "executionModel": "sync",
                "authScopes": [],
            },
            {
                "op": "todos.watch:v1",
                "description": "Watch for changes to todo items via WebSocket stream",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "filter": {
                            "type": "string",
                            "enum": ["all", "completed", "pending"],
                            "default": "all",
                        },
                    },
                    "additionalProperties": False,
                },
                "resultSchema": _WATCH_TODOS_FRAME_SCHEMA,
                "sideEffecting": False,
                "idempotencyRequired": False,
                "executionModel": "stream",
                "authScopes": ["todos:read"],
                "supportedTransports": ["wss"],
                "supportedEncodings": ["json"],
                "frameSchema": _WATCH_TODOS_FRAME_SCHEMA,
                "ttlSeconds": 3600,
            },
            {
                "op": "todos.attach:v1",
                "description": "Attach a file to a todo item",
                "argsSchema": {
                    "type": "object",
                    "properties": {
                        "todoId": {"type": "string"},
                        "ref": {"type": "string"},
                    },
                    "required": ["todoId"],
                    "additionalProperties": False,
                },
                "resultSchema": {
                    "type": "object",
                    "properties": {
                        "todoId": {"type": "string"},
                        "attachmentId": {"type": "string"},
                        "contentType": {"type": "string"},
                        "filename": {"type": "string"},
                    },
                    "required": ["todoId", "attachmentId", "contentType", "filename"],
                    "additionalProperties": False,
                },
                "sideEffecting": True,
                "idempotencyRequired": True,
                "executionModel": "sync",
                "authScopes": ["todos:write"],
                "mediaSchema": {
                    "name": "file",
                    "required": False,
                    "acceptedTypes": ["image/png", "image/jpeg", "application/pdf", "text/plain"],
                    "maxBytes": 10485760,
                },
            },
        ],
    }

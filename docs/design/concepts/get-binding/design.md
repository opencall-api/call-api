# GET binding: design

## Handling a request

```mermaid
flowchart TD
  A["GET /ops/..."] --> B{"Segments after /ops/"}
  B -->|"one"| P["Poll by requestId"]
  B -->|"two, second is chunks"| C["Chunk retrieval"]
  B -->|"has a version segment"| D{"Operation exists?"}
  B -->|"anything else"| N["Not an operation call: other routes"]
  D -->|"no"| X["400"]
  D -->|"removed"| G["410"]
  D -->|"yes"| E{"Has a get block?"}
  E -->|"no"| H{"Arguments in the address?"}
  H -->|"no"| M["405, Allow: POST"]
  H -->|"yes"| X
  E -->|"yes"| F{"No query string, right number of arguments?"}
  F -->|"no"| X
  F -->|"yes"| V{"Decoded arguments pass argsSchema?"}
  V -->|"no"| X
  V -->|"yes"| R["Run the operation"]
```

Every branch that ends in `400`, `405` or `410` is `no-store`.

## Alternatives rejected

- **Arguments as one encoded JSON value** (`?args={...}`). Supports any argument type, but the cache key then depends on key order and whitespace, and the address is unreadable.
- **Query parameters for all arguments.** The same problem with order. Deferred in the issue, not ruled out.
- **HTTP `QUERY`.** A safe method with a body fits the envelope best, but browsers and CDNs do not cache it widely, which is the whole point here.
- **Converting strings by schema type** (`"47"` to `47`). `47`, `47.0` and `047` would be one call at three URLs, and servers in different languages would convert differently.
- **A new `endpoints` value.** `endpoints` describes every operation; `GET` applies to some.

## What implementations have to change

- No server in this repository or `ts-tools` implements `POST /ops/{path}/{version}` yet. The demo advertises `"path"` in `endpoints` but has no route for it.
- The demo treats every `GET /ops/...` as polling, and any path containing `/chunks` as chunk retrieval (`demo/api/src/server.ts`). Both need the segment rules above.
- `ts-tools` implements the `GET` side: `GetPolicy` in `@opencall/types`, `handleGet` and the registry checks in `@opencall/server`, `callGet` in `@opencall/client`.

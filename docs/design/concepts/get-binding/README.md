# GET binding

**Level**: 🛣️ Highway · **Complexity**: 🟨 Moderate · **Status**: 🟢 Settled (round 3)
**Validation**: ✅ empirically_tested · **POC**: ✅ complete, see [STATUS](../../STATUS.md#trial)
**Spec**: [GET for Read-Only Operations](../../../../specification.md#get-for-read-only-operations)

## Problem

The path endpoint exists so that HTTP infrastructure can cache operations, but it is `POST` with the arguments in the body. Browsers and most CDNs do not cache that, and the URL is the same for every set of arguments.

## Solution

`GET /ops/{path}/{version}/{arg}...`, allowed per operation by a `get` block in the registry that names the arguments in order. `POST` is unchanged.

## Decisions

From the issue: path arguments only, strings only, no `get` on side-effecting operations, `405` when not allowed, `HEAD` alongside `GET`, `get` allowed without `cache.enabled`.

Beyond the issue (confirmed 2026-12-27):

- **`sync` only.** A `202` belongs to the caller who caused it.
- **`get.path` must cover every required argument.** Otherwise every `GET` would fail validation.
- **`.`, `..` and empty arguments are `POST` only.** URL parsers resolve dot segments even when they are written `%2E%2E`. Checked: `/ops/o/get/v1/%2E%2E` parses to `/ops/o/get/`.
- **Split before decoding.** Otherwise `%2F` in an argument adds a segment.
- **No operation name segment may look like a version**, on any service with the path endpoint. `/ops/a/v1/v1` would have two meanings, for `POST` as well.
- **A query string is `400`.** If servers ignored it now, giving it a meaning later would be a breaking change.
- **Changing `get.path` is a breaking change; adding `get` is not.** Its order is part of the address.

Added after the gates:

- **The server refuses bad segments with `400`**: empty, `.`, `..`, malformed encoding, invalid UTF-8. The rule used to bind clients only.
- **Arguments in the address of a `POST`-only operation are `400`.** The two `405` rules used to point at each other.
- **A change that makes an operation break the `get` rules is a breaking change**, even one that is otherwise safe.

Details and rejected alternatives: [design.md](design.md). Depends on [cache-semantics](../cache-semantics/README.md).

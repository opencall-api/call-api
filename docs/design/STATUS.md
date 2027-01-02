# OpenCALL design status

**Scope**: [issue #21](https://github.com/opencall-api/call-api/issues/21), `GET` for read-only operations
**Current round**: 3 (complete). Settled
**Last updated**: 2026-12-28

`specification.md` is the source of truth. These files record why it says what it does.

## Coverage

| Concept | Round 1 | Round 2 | Round 3 | Status | Level | Complexity | Risk | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| [get-binding](concepts/get-binding/README.md) | Done | Decisions confirmed | Gates and trial | 🟢 Settled | 🛣️ Highway | 🟨 Moderate | 🟢 Low | Implemented in `ts-tools` |
| [cache-semantics](concepts/cache-semantics/README.md) | Done | Decisions confirmed | Gates and trial | 🟢 Settled | 🛣️ Highway | 🟨 Moderate | 🟢 Low | Implemented in `ts-tools` |

**Features**: 4 of 4 verified, see [FEATURES.md](features/FEATURES.md).

## Conflicts found with the existing spec

| # | Conflict | Resolution |
| --- | --- | --- |
| 1 | `scope: "public"` lets a shared cache answer without an auth check. Harmless while nothing cached `POST`; real with `GET`. | `get` with `public` requires empty `authScopes` and a result that is the same for everyone |
| 2 | The ETag identified the request, so a changed result still gave `304` | ETag hashes the result; the old formula stays as the cache key |
| 3 | `requestId` and `meta` differ between runs, so an ETag over the result cannot be a strong validator | Weak ETag, `W/"..."` |
| 4 | "Per-operation endpoint declarations are not part of the registry entry" | Reworded: `POST` is service-level, `GET` is per operation |
| 5 | "`/ops/{requestId}` uses `GET`, so it does not collide" was the reason there was no clash | Replaced with the segment-count reason |
| 6 | `cache.vary` allowed argument paths and put them in the ETag | Arguments are already in the cache key; only headers go in `Vary` |
| 7 | `async`, `stream` and escalated `sync` operations answer `202` with a per-caller `location` | `get` is `sync` only; `202` and `303` are `no-store` |
| 8 | A matching `If-None-Match` on `POST` gave `304`. RFC 9110 rules that out (9.3.3, 13.1.2) | ETags and `304` are for `GET` and `HEAD` only. A `POST` ignores the header, or gives `412` where the address also answers `GET` |
| 9 | The spec relied on CDNs caching `POST` by body. RFC 9110 (9.3.3) says a cached response cannot satisfy a `POST` | Described as an extension this spec does not define |

## Open questions

None. `callVersion` moved from `2026-02-10` to `2026-12-28` with this change.

## Gates

A separate reviewing agent walked 24 scenarios through the spec, then checked the fixes and traced the spec against the `ts-tools` code.

| Gate | Found | Result |
| --- | --- | --- |
| Scenarios, against the spec | 1 critical, 1 high, 6 medium, 6 low | All fixed, and confirmed by the reviewer |
| Simulation, against the code | 1 critical, 2 medium, 5 low | All fixed, with regression tests for the code. Not reviewed a third time |

The two critical findings: a server's own cache could give one user's `private` result to another (spec), and an empty JSDoc tag could hide an operation's scopes, so that a protected result was cached as public (library, older than this change).

## Trial

The library was run behind two caches on 2026-12-28:

- **Browser**: Chrome 133 on Android. A repeated `GET` did not reach the server, a stale one got `304`, a changed result got `200`, a second user did not see the first user's result, and a repeated `POST` always reached the server.
- **Shared cache**: `http-cache-semantics`, an implementation of RFC 9111, in shared mode. `public` results were shared between callers; `private` results and errors were never stored.

The published demo was then tried behind Cloudflare on 2027-01-02, with the cache rule in `demo/cloudflare/cache-rule.json`. `demo/live-tests` repeats these checks:

- A `public` result was answered from the CDN's store, with its `max-age` unchanged, to callers with and without a token. A caller that had the result got `304` from the CDN.
- When the stored result expired, Cloudflare sent its `ETag` to the API, got `304`, and kept the result. So a `requestId` can repeat for longer than `ttl`.
- `private` results, errors and polling responses were never stored.
- Cloudflare ignores `Vary` by default, but its cache key includes `Origin`, so each calling site has its own copy.

## Remaining work

- [x] Try it behind a real CDN
- [x] `GET` in the reference servers, with shared tests
- [x] `GET` and path addresses in the demo
- [x] `callVersion` and package versions: `@opencall/types` 0.4.1, `@opencall/server` 0.6.1, `@opencall/client` 0.3.1
- [x] `@opencall/server` 0.6.1 reports `2026-12-28` by default, and the demo and the TypeScript reference server use its value

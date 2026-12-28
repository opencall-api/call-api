# Cache semantics

**Level**: 🛣️ Highway · **Complexity**: 🟨 Moderate · **Status**: 🟢 Settled (round 3)
**Validation**: ✅ empirically_tested · **POC**: ✅ complete, see [STATUS](../../STATUS.md#trial)
**Spec**: [Cache Key and ETag](../../../../specification.md#cache-key-and-etag), [Caching a GET Response](../../../../specification.md#caching-a-get-response)

## Problem

The spec's cache rules had not been exercised, because almost nothing caches a `POST`. `GET` makes browsers and CDNs act on them, so they have to be right.

## Decisions

From the issue: the ETag identifies the result; error envelopes are `no-store`; `requestId` in a cached response is that of the run that made it.

Beyond the issue (confirmed 2026-12-27):

- **`public` needs empty `authScopes`.** RFC 9111 (3.5) lets a shared cache reuse a `public` response even when the request had an `Authorization` header, so scopes are never checked on a hit. The issue's example gives `orders.getItem:v1` a `public` scope; an order normally belongs to one customer, so the spec uses `catalog.getItem:v1` instead.
- **Weak ETag.** A strong one must change whenever the body does (RFC 9110, 8.8.1), and `requestId` always does.
- **Only a `200` with an inline result is cached.** Not just errors with `200`: caches may also store `404`, `405` and `410` unless told not to, and `202` and `303` can carry credentials.
- **`Vary` names the credential header** for `private` and `tenant`, so a browser does not show one user's result to the next.
- **The old ETag formula is kept as the cache key** for `POST`. That is what it always described.
- **ETags and conditional requests are for `GET` and `HEAD` only.** The issue proposed correcting the `POST` ETag. HTTP goes further: `304` is not a possible response to `POST`, and an ETag describes what `GET` returns at the same URL. Alternatives are in the design.

Added after the gates:

- **A server's own cache checks the caller and keys by caller or tenant.** Without that, one user's `private` result could answer another.
- **A `public` operation answers `GET` without credentials, and its whole response is the same for everyone**, `meta.tenantId` included. Otherwise a cache hit and a miss would treat one caller differently.
- **`max-age` should stop at the sunset date**, and restricting a `public` operation needs a purge or a lower `ttl` first.

Consequences are traced in [design.md](design.md). Used by [get-binding](../get-binding/README.md).

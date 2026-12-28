# Cache semantics: design

## Scenarios traced on paper

| Scenario | Before | With this draft |
| --- | --- | --- |
| Item changes; client revalidates | Same args, same ETag, `304` with the old result | New result, new ETag, `200` |
| "Item not found" (`200`, `state: "error"`), then the item is created | Cached as a success for `ttl` | `no-store`, next call sees the item |
| Caller without `catalog:read` requests a cached `public` item | Served by the CDN | Not possible: `get` with `public` cannot have scopes |
| User A logs out, user B logs in on the same browser | A's `private` result could be reused | `Vary` on the credential header prevents it |
| `sync` operation escalates to `202` | Not stated | `no-store` |
| Operation starts allowing `GET` after callers got a `405` | `405` could be cached | `no-store` |
| `POST` with a matching `If-None-Match`, address has no `GET` | `304` | Header ignored, operation runs, `200` |
| The same, address also answers `GET` (`get.path` is empty) | `304` | `412`, as HTTP requires |

## Alternatives rejected for conditional `POST`

- **Keep `304`.** RFC 9110 lists it among the statuses a `POST` cannot have, and generic clients and proxies need not handle it.
- **`412` for every match.** At most `POST` addresses there is no representation to compare with, so the condition does not apply. It would also turn a harmless read into an error.
- **Answer `303` to the `GET` address.** Valid HTTP, but it costs a round trip and changes what existing `POST` callers receive.
- **`Content-Location` with the `GET` address on a `POST` response.** Valid, and it would tell a caller where the cacheable copy is. Not needed to resolve the conflict, since the registry already says so. It could be added later.

## Limits

- An ETag saves transfer, not work: the server has to know the current result to compare it. `ttl` is what saves work.
- A result can be stale for up to `ttl` in caches the server cannot reach. `cache.tags` helps only with CDNs that support purging by tag.
- `tenant` is sent as `private`, so shared caches do not store it. Per-tenant CDN caching is not covered.

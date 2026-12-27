# FEAT-GET-CACHING: Cache and revalidate

**Concept**: [cache-semantics](../../concepts/cache-semantics/README.md) · **Status**: 🧪 Verified · **Marker**: `@feature FEAT-GET-CACHING`
**Design**: [Caching a GET Response](../../../../specification.md#caching-a-get-response)

## Acceptance criteria

- WHEN a cacheable operation returns an inline result THE SYSTEM SHALL send `Cache-Control`, a weak `ETag` and the right `Vary`
- WHEN `If-None-Match` matches the current result THE SYSTEM SHALL answer `304`
- IF a response is anything else THEN THE SYSTEM SHALL send `no-store`

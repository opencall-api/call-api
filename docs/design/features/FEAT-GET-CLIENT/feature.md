# FEAT-GET-CLIENT: Call with `GET`

**Concept**: [get-binding](../../concepts/get-binding/README.md) · **Status**: 🧪 Verified · **Marker**: `@feature FEAT-GET-CLIENT`
**Design**: [Address Rules](../../../../specification.md#address-rules)

## Acceptance criteria

- WHEN arguments can go in an address THE SYSTEM SHALL send a `GET`
- IF they cannot THEN THE SYSTEM SHALL send `POST /call`

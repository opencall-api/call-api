# FEAT-GET-ROUTING: Match a `GET` address

**Concept**: [get-binding](../../concepts/get-binding/README.md) · **Status**: 🧪 Verified · **Marker**: `@feature FEAT-GET-ROUTING`
**Design**: [Address Rules](../../../../specification.md#address-rules)

## Acceptance criteria

- WHEN a `GET` or `HEAD` names an operation that allows it THE SYSTEM SHALL run it with the decoded arguments
- IF an address breaks an address rule THEN THE SYSTEM SHALL answer `400`, `405` or `410` with `no-store`
- WHEN an address is for polling or chunks THE SYSTEM SHALL leave it to those routes

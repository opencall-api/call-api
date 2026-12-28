# FEAT-GET-REGISTRY: Declare and check `get`

**Concept**: [get-binding](../../concepts/get-binding/README.md) · **Status**: 🧪 Verified · **Marker**: `@feature FEAT-GET-REGISTRY`
**Design**: [Allowing GET](../../../../specification.md#allowing-get)

## Acceptance criteria

- WHEN an operation declares `get` THE SYSTEM SHALL publish it in the registry entry
- IF an operation that declares `get` breaks a rule in Allowing GET THEN THE SYSTEM SHALL fail the build and name the rule
- IF a service lists `path` and an operation name has a version-like segment THEN THE SYSTEM SHALL fail the build

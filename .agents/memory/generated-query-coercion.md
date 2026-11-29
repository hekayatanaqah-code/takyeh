---
name: Required query string validation
description: Generated string coercion does not prove a required query parameter was actually supplied.
---

For required query strings, validate that the raw Express query value is a nonempty string before relying on generated coercing validators.

**Why:** This project's generated validators use `z.coerce.string()`. Missing values can become the literal string `"undefined"`, which passes a minimum length of one, so the OpenAPI `required` declaration alone does not enforce actual input presence.

**How to apply:** Keep the contract and generated types, but additionally reject missing, array, object or whitespace-only inputs at the route boundary. Test omissions as well as valid values; never patch generated output manually.

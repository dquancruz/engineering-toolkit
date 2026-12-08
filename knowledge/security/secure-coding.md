# Secure coding

Notes organised by the kind of mistake, with the [OWASP Top 10](https://owasp.org/Top10/) as the index. They complement the [threat model checklist](../../checklists/en/threat-model.md): that one says what to ask, this one what to do.

## Access control

- Check authorization on the server, on every route, for the specific resource. A hidden button is not a control.
- Scope the query to the user instead of loading by ID and checking later: `findOne({ id, ownerId: user.id })`.
- Deny by default: a new route without a rule must be closed, not open.

## Input and injection

- Validate type, size and allowed values with a schema at the boundary, and reject unknown fields.
- Use parameters in queries. With document databases, validate types too: an object where a string is expected can become a query operator.
- Start processes with a list of arguments, never a shell line built from input.
- Escape output for where it goes (HTML, attribute, URL, log).

## Passwords, sessions and tokens

- Hash passwords with a slow, salted algorithm (argon2id, or bcrypt with a high cost). A plain hash such as SHA-256 is not enough.
- Session cookies: `HttpOnly`, `Secure`, `SameSite`.
- On a JWT verify the signature with a fixed algorithm, and `exp`, `aud` and `iss`. Decoding is not verifying.
- Limit the rate of login, registration and password reset.

## Secrets

- Never in the repository, the logs, error messages or anything a browser downloads.
- Keep them in a secret manager; give each service its own, and be able to rotate it.
- A secret that was committed is replaced, even if the commit is removed.

## Outgoing requests (SSRF)

- When the URL comes from a user, allow a list of hosts. Blocking private ranges alone is easy to bypass (redirects, DNS that changes between the check and the request).

## Configuration and dependencies

- Safe defaults: debug endpoints off, detailed errors only in logs.
- Set the security headers (CSP, HSTS, `X-Content-Type-Options`).
- Commit the lockfile, audit in CI and justify every new dependency.

## Logging

- Record sign-ins, permission failures and changes to sensitive data, with who and when.
- Never record passwords, tokens or more personal data than needed.

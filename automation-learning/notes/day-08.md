# Day 8 — Authentication and Credential Handling

## Practice workflow

`Manual Trigger → HTTP Request → Edit Fields`

The HTTP Request node used GET requests to HTTPBin. Credentials were created and selected in n8n rather than putting login data in the request URL or workflow fields.

## Basic Auth

- Endpoint: `https://httpbin.org/basic-auth/n8nstudent/day8demo`
- Authentication: **Generic Credential Type → Basic Auth**
- A Basic Auth credential was saved in n8n and attached to the HTTP Request node.
- With the credential selected, HTTPBin returned `authenticated: true`, user `n8nstudent`, and `authorized: true`.
- With Authentication changed to **None**, the same request returned HTTP 401. This confirmed the endpoint requires credentials.

The username and password used here are practice-only values. Do not reuse them for real accounts or commit real credentials to the repository.

## Bearer token in a header credential

- Endpoint: `https://httpbin.org/bearer`
- Authentication: **Generic Credential Type → Header Auth**
- The saved header credential used header name `Authorization` with a practice-only Bearer token value.
- HTTPBin returned `authenticated: true` and echoed the dummy token in its response.

## Remove token data from downstream output

The Edit Fields node was configured with **Include Other Input Fields** off and mapped only:

- `authenticated` (Boolean): `{{ $json.authenticated }}`
- `authMethod` (String): fixed value `Bearer`

The final output contained only `authenticated: true` and `authMethod: "Bearer"`; the echoed token was excluded. This is a useful allowlist pattern when a service response contains sensitive fields.

## Concepts practiced

- Basic Auth sends a username/password pair; Header Auth can send a Bearer token in the `Authorization` header.
- n8n credentials store authentication values separately from ordinary workflow fields.
- A 401 response is expected when a protected endpoint receives no valid authentication.
- Keep real secrets out of URLs, workflow JSON, screenshots, logs and committed files.
- Restrict credential use to the needed request domain when the credential UI offers that option.
- Map only the response fields downstream nodes need; do not pass tokens along unnecessarily.

Day 8 is complete. No workflow export or credential values were added to the repository.

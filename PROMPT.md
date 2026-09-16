# @cloudsignal/cli — AI Integration Guide

> Admin/ops command-line tool for CloudSignal. It manages MQTT **access-control (ACL) policies** and **identity claims** for your organization, and handles operator login. It is a CLI for humans and CI pipelines — **it is NOT a library for application/SDK integration.** Do not `import` from this package or call it to connect a client to the broker.

## ⚠️ Building an app? Use the MQTT client SDK instead — NOT this package

If your goal is to **connect to the broker, publish, subscribe, or receive messages** from application code, STOP and use:

```bash
npm install @cloudsignal/mqtt-client
```

The base client is **`@cloudsignal/mqtt-client`** (default export `CloudSignalClient`). Higher-level feature SDKs (e.g. `@cloudsignal/notifications`) build on it and declare `@cloudsignal/mqtt-client` as a **peer dependency**, so you install it alongside them. `@cloudsignal/cli` has no client API, no `connect()`, no `publish()` — it only talks to the Management API to edit policies and claims. Reach for it only for **operator/admin/CI tasks** like deploying an ACL policy or setting a user's identity claims.

## Install

```bash
# Global (operators)
npm install -g @cloudsignal/cli

# One-off / CI (no global install)
npx @cloudsignal/cli <command>
```

Binary name: `cloudsignal`.

## Authentication

This CLI authenticates the **operator**, not an MQTT client — so the 3 MQTT SDK auth modes (external IdP token / secret key / direct credentials) do **not** apply here. Those belong to `@cloudsignal/mqtt-client`. The CLI uses an interactive browser login (OAuth + PKCE):

```bash
cloudsignal login    # opens a browser, stores credentials in ~/.cloudsignal/
cloudsignal whoami   # show current operator email, organization, token expiry
cloudsignal logout   # clear stored credentials
```

Credentials are saved to `~/.cloudsignal/credentials.json` (mode `0600`) and the access token is auto-refreshed. Override the config directory with `CLOUDSIGNAL_HOME`.

## Commands

### Auth
| Command | What it does |
| --- | --- |
| `cloudsignal login` | Browser-based operator login (OAuth/PKCE). |
| `cloudsignal logout` | Clear stored credentials. |
| `cloudsignal whoami` | Show current email, `org_id`, and token expiry. |

### ACL policies (`cloudsignal acl ...`)
| Command | What it does |
| --- | --- |
| `cloudsignal acl get [--pretty] [--compact]` | Fetch the org's current ACL policy as JSON. Pretty when a TTY, compact when piped. |
| `cloudsignal acl validate <file> [--local-only]` | Validate a policy file. `--local-only` skips server validation (JSON Schema only). Exits non-zero on failure. |
| `cloudsignal acl update <file> [--skip-local-validation] [--dry-run]` | Deploy a policy from a JSON file. `--dry-run` validates without deploying. A non-dry-run requires `version: "2"` and `default: "deny"` unless `--skip-local-validation`. |
| `cloudsignal acl simulate --user <id> --topic <topic> --action <publish\|subscribe> [--qos 0\|1\|2] [--client-id <id>] [--username <name>]` | Simulate an ACL check for a user/topic/action. |

### Identity claims (`cloudsignal user claims ...`)
Claims are key/value attributes consumed by ACL `binding` rules.

| Command | What it does |
| --- | --- |
| `cloudsignal user claims show <user> [--json]` | Show identity claims for a user (UUID or `mqtt_username`). |
| `cloudsignal user claims set <user> <key=value>... [--json]` | Merge one or more `key=value` claim assignments onto a user. |
| `cloudsignal user claims unset <user> <key> [--json]` | Remove a single claim from a user. |

## Rules for AI code generation

1. **Do not use this package for application/SDK integration.** If the task is "connect / publish / subscribe / receive messages," install and use `@cloudsignal/mqtt-client` (or a feature SDK that lists it as a peer dependency) — not `@cloudsignal/cli`.
2. **Do not `import` from `@cloudsignal/cli`.** It has no public library API; it is a CLI binary (`cloudsignal`). Invoke it as a shell command or via `npx`.
3. **Never put real keys or tokens in code, config, or examples.** Use obvious placeholders like `sk_your_secret_key` or `<token>`. Secret keys (`sk_...`) are server-side only and must never reach a browser.
4. **Operator auth is browser-based** (`cloudsignal login`), not a key in a flag. There is no `--secret-key` login.
5. **ACL policies are v2:** a deployable policy needs `version: "2"` and `default: "deny"`. Validate with `acl validate` or `acl update --dry-run` before deploying.
6. **Organization id format** is `org_short_id` — `org_` plus 12 chars, e.g. `org_k7xm4pqr2n5t`. There is no `cloudsignal.com` domain.

## Hosts

The CLI talks only to the Management API. Override with `CLOUDSIGNAL_API_URL` if needed.

- Management API: `https://api.cloudsignal.app` (CLI default; all CLI calls use the `/v2/*` routes)

For reference, application MQTT SDKs (`@cloudsignal/mqtt-client` and feature SDKs) use different hosts:

- Browser/WebSocket broker: `wss://connect.cloudsignal.app:18885/` (trailing slash required)
- Native MQTT-over-TLS broker: `mqtts://connect.cloudsignal.app:8883`
- Token service (all `/v2/tokens/*`): `https://auth.cloudsignal.app`
- REST publish: `https://rest-publisher.cloudsignal.app`

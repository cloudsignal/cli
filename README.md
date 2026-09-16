# @cloudsignal/cli

Admin/ops command-line tool for CloudSignal. Manage your MQTT **access-control (ACL) policies** and **identity claims**, and handle operator login — from your terminal or CI.

> **Building an application?** This is an admin CLI, not a client library. To connect to the broker, publish, subscribe, or receive messages from app code, use **[`@cloudsignal/mqtt-client`](https://www.npmjs.com/package/@cloudsignal/mqtt-client)** (or a feature SDK such as `@cloudsignal/notifications`, which depends on it as a peer). This package has no client API and should not be imported.

## Install

```bash
# Global (operators)
npm install -g @cloudsignal/cli

# One-off / CI
npx @cloudsignal/cli <command>
```

Binary name: `cloudsignal`.

## Authentication

```bash
cloudsignal login    # browser-based OAuth/PKCE login
cloudsignal whoami   # show current email, organization, token expiry
cloudsignal logout   # clear stored credentials
```

Credentials are stored in `~/.cloudsignal/credentials.json` (mode `0600`) and the access token is refreshed automatically. Set `CLOUDSIGNAL_HOME` to change the config directory and `CLOUDSIGNAL_API_URL` to point at a different Management API.

## Commands

### ACL policies

```bash
cloudsignal acl get [--pretty] [--compact]
cloudsignal acl validate <file> [--local-only]
cloudsignal acl update <file> [--skip-local-validation] [--dry-run]
cloudsignal acl simulate --user <id> --topic <topic> --action <publish|subscribe> \
  [--qos 0|1|2] [--client-id <id>] [--username <name>]
```

A deployable policy must set `version: "2"` and `default: "deny"`. Use `acl validate` or `acl update --dry-run` before deploying.

### Identity claims

Claims are key/value attributes consumed by ACL `binding` rules.

```bash
cloudsignal user claims show <user> [--json]
cloudsignal user claims set <user> <key=value>... [--json]
cloudsignal user claims unset <user> <key> [--json]
```

`<user>` accepts a user UUID or an `mqtt_username`.

## Hosts

The CLI talks to the Management API at `https://api.cloudsignal.app` (override with `CLOUDSIGNAL_API_URL`). Organization ids use the `org_short_id` format (`org_` + 12 chars), e.g. `org_k7xm4pqr2n5t`.

## Version checking

The CLI checks for a newer version and for a minimum supported version. Most
invocations do no network work at all: it refreshes at most once every 24
hours, on every `cloudsignal login`, and when a cached minimum would block.

| Variable | Effect |
|---|---|
| `CLOUDSIGNAL_SKIP_VERSION_CHECK=1` | Skips the routine refresh and the upgrade notice. Does not skip the minimum-version block, or the refresh that repairs a wrong one. |
| `CLOUDSIGNAL_DEBUG=1` | Prints why a version check failed. Checks fail silently otherwise. |
| `CLOUDSIGNAL_HOME` | Where the version cache lives, alongside your config and credentials. |

A failed check never introduces a minimum version or raises one, so an outage
or an offline machine cannot start blocking you. A minimum version already in
your cache stays in force, so going offline is not a way around it. If a
minimum version is in force and your installed version is below it, the CLI
refuses to run and prints how to upgrade. `--version`, `--help`, `cloudsignal`
with no command, and `cloudsignal logout` are never blocked.

## AI agents

Machine-readable integration guidance lives in [`PROMPT.md`](./PROMPT.md) and [`llms.txt`](./llms.txt).

## License

MIT

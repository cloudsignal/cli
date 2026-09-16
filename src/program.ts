import { Command } from 'commander'
import { getInstalledVersion } from './lib/pkg.js'
import { VersionGateBlocked } from './lib/version-check.js'
import { loginCommand } from './commands/login.js'
import { logoutCommand } from './commands/logout.js'
import { whoamiCommand } from './commands/whoami.js'
import { aclGetCommand } from './commands/acl/get.js'
import { aclValidateCommand } from './commands/acl/validate.js'
import { aclUpdateCommand } from './commands/acl/update.js'
import { aclSimulateCommand } from './commands/acl/simulate.js'
import { userClaimsShowCommand } from './commands/user/claims/show.js'
import { userClaimsSetCommand } from './commands/user/claims/set.js'
import { userClaimsUnsetCommand } from './commands/user/claims/unset.js'

/** Runs the version gate for one command. Injected so it can be faked. */
export type VersionCheckFn = (commandName: string) => Promise<void>

/**
 * Commands that must work even when the CLI is blocked.
 *
 * Only `logout` is listed. `--version`, `--help`, a bare `cloudsignal`, and a
 * bare group like `cloudsignal acl` all exit during parse without an action
 * handler, so commander never fires a preAction hook for them. Verified
 * against the installed commander in version-gate-lifecycle.test.ts.
 */
export const VERSION_CHECK_EXEMPT: ReadonlySet<string> = new Set(['logout'])

export function buildProgram(runVersionCheck: VersionCheckFn): Command {
  const program = new Command()

  program
    .name('cloudsignal')
    .description('CloudSignal CLI — manage your MQTT access control policies')
    .version(getInstalledVersion() ?? 'unknown')

  program.hook('preAction', async (_thisCommand, actionCommand) => {
    if (VERSION_CHECK_EXEMPT.has(actionCommand.name())) return
    try {
      await runVersionCheck(actionCommand.name())
    } catch (err) {
      // A block MUST propagate: rejecting is how commander is stopped from
      // running the command. Anything else is swallowed, because a failed
      // version check must never break a working CLI.
      if (err instanceof VersionGateBlocked) throw err
    }
  })

  program
    .command('login')
    .description('Log in to CloudSignal via browser')
    .action(async () => {
      try {
        await loginCommand()
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`)
        process.exit(1)
      }
    })

  program
    .command('logout')
    .description('Log out and clear stored credentials')
    .action(() => {
      logoutCommand()
    })

  program
    .command('whoami')
    .description('Show current authentication status')
    .action(async () => {
      try {
        await whoamiCommand()
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`)
        process.exit(1)
      }
    })

  const acl = program
    .command('acl')
    .description('Manage ACL policies')

  acl
    .command('get')
    .description('Fetch the current ACL policy')
    .option('--pretty', 'Output formatted JSON')
    .option('--compact', 'Output minified JSON')
    .action(async (options) => {
      try {
        await aclGetCommand(options)
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`)
        process.exit(1)
      }
    })

  acl
    .command('validate <file>')
    .description('Validate an ACL policy file')
    .option('--local-only', 'Skip server validation, only check JSON Schema')
    .action(async (file, options) => {
      try {
        const exitCode = await aclValidateCommand(file, options)
        process.exit(exitCode)
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`)
        process.exit(1)
      }
    })

  acl
    .command('update <file>')
    .description('Deploy an ACL policy from a JSON file')
    .option('--skip-local-validation', 'Skip local schema check')
    .option('--dry-run', 'Validate only, do not deploy')
    .action(async (file, options) => {
      try {
        await aclUpdateCommand(file, options)
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`)
        process.exit(1)
      }
    })

  acl
    .command('simulate')
    .description('Simulate an ACL check for a user and topic')
    .requiredOption('--user <mqtt_user_id>', 'MQTT user UUID')
    .requiredOption('--topic <topic>', 'MQTT topic to test')
    .requiredOption('--action <action>', 'Action: publish or subscribe')
    .option('--qos <level>', 'QoS level (0, 1, or 2)', '0')
    .option('--client-id <id>', 'Simulate the MQTT connection-time client_id binding')
    .option('--username <name>', 'Override the connection-time username binding')
    .action(async (options) => {
      try {
        await aclSimulateCommand({
          user: options.user,
          topic: options.topic,
          action: options.action as 'publish' | 'subscribe',
          qos: parseInt(options.qos, 10),
          clientId: options.clientId,
          username: options.username,
        })
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`)
        process.exit(1)
      }
    })

  // identity-claims management
  const user = program
    .command('user')
    .description('Manage MQTT users')

  const userClaims = user
    .command('claims')
    .description('Manage identity claims used by ACL `binding` rules')

  userClaims
    .command('show <user>')
    .description('Show identity claims for a user (UUID or mqtt_username)')
    .option('--json', 'Output as JSON')
    .action(async (userArg, options) => {
      try {
        await userClaimsShowCommand(userArg, options)
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`)
        process.exit(1)
      }
    })

  userClaims
    .command('set <user> <assignments...>')
    .description('Merge claim assignments (key=value) for a user')
    .option('--json', 'Output as JSON')
    .action(async (userArg, assignments, options) => {
      try {
        await userClaimsSetCommand(userArg, assignments, options)
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`)
        process.exit(1)
      }
    })

  userClaims
    .command('unset <user> <key>')
    .description('Remove a single identity claim from a user')
    .option('--json', 'Output as JSON')
    .action(async (userArg, key, options) => {
      try {
        await userClaimsUnsetCommand(userArg, key, options)
      } catch (err) {
        console.error(`Error: ${(err as Error).message}`)
        process.exit(1)
      }
    })

  return program
}

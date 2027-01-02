import { execAdb, execAdbShell } from "./adb.js"

/**
 * Quotes a value as one literal argument of a POSIX shell, such as the one `adb shell` runs its
 * command line in.
 */
export function quoteShellArg(value: string): string {
  if (value.includes("\0")) throw new Error("A shell argument cannot contain a NUL character")
  return `'${value.replaceAll("'", "'\\''")}'`
}

/**
 * ADB joins its arguments with spaces and the device shell parses the result, so they have to be
 * quoted here.
 */
export function shellCommand(executable: string, args: string[]): string {
  return [executable, ...args.map(quoteShellArg)].join(" ")
}

/**
 * Runs a fixed executable with literal arguments. Unlike `execAdbShell`, no argument is parsed as
 * shell syntax.
 */
export async function execAdbShellArgs(
  serial: string,
  executable: string,
  args: string[],
  timeout?: number
): Promise<string> {
  return execAdbShell(serial, shellCommand(executable, args), timeout)
}

/**
 * Runs a device command that carries or returns private text. A failure reports only the operation:
 * the usual ADB error quotes the whole command line and the device's output.
 */
export async function execAdbPrivate(
  serial: string,
  operation: string,
  command: string
): Promise<string> {
  try {
    const { stdout } = await execAdb(["-s", serial, "shell", command])
    return stdout.trim()
  } catch (error) {
    const { code, killed } = ((error as Error).cause ?? {}) as { code?: unknown; killed?: boolean }
    const reason = killed ? "timed out" : typeof code === "number" ? `exit code ${code}` : "ADB could not run it"
    // The raw error quotes the command line and device output, so it can carry private text.
    // eslint-disable-next-line preserve-caught-error -- attaching it would leak private text
    throw new Error(`${operation} failed on the device (${reason})`)
  }
}

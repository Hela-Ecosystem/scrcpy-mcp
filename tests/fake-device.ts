import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"

/**
 * A stand-in for a phone: "adb shell" joins its arguments and hands them to a real POSIX shell, as
 * ADB does, where "input" and "screenrecord" are stubs that record their exact arguments.
 * Import it before any module that reads ADB_PATH.
 */
export const home = mkdtempSync(join(tmpdir(), "fake-device-"))
/** Created by a payload only when the shell interprets it. */
export const canary = join(home, "canary")
const bin = join(home, "bin")
mkdirSync(bin)

function script(name: string, ...lines: string[]): string {
  const path = join(bin, name)
  writeFileSync(path, ["#!/bin/sh", "H='" + home + "'", ...lines, ""].join("\n"))
  chmodSync(path, 0o755)
  return path
}
const record = (log: string, name: string) => "{ printf '%s\\000' " + name + ' "$@"; printf \'\\001\'; } >> "$H/' + log + '"'

script("input", record("calls", "input"), '[ ! -e "$H/input-fails" ] || { echo "cannot type $*" >&2; exit 7; }')
script("screenrecord", record("calls", "screenrecord"), '[ ! -e "$H/record-fails" ] || { echo "Unable to open file" >&2; exit 1; }', "exec sleep 20")
script("uiautomator", ":")
script("dumpsys", "echo mWakefulness=Awake", "echo 'mCurrentFocus=Window{1 u0 com.example/.Main}'")
script("getprop", "echo 34")
script("cat", 'exec /bin/cat "$H/ui.xml"')
script("rm", ":")
script(
  "cmd",
  'if [ "$2" = get ]; then /bin/cat "$H/clipboard" 2>/dev/null || echo "not found"; exit 0; fi',
  '[ ! -e "$H/clipboard-fails" ] || { echo "refused: $(/bin/cat)" >&2; exit 9; }',
  'exec /bin/cat > "$H/clipboard"'
)
script("service", '/bin/cat "$H/service" 2>/dev/null')
process.env.ADB_PATH = script(
  "adb",
  record("adb-calls", "adb"),
  'if [ "$3" = pull ]; then exec /bin/cp "$4" "$5"; fi',
  "shift 3",
  'PATH="$H/bin:/usr/bin:/bin" exec /bin/sh -c "$*"'
)

const field = (text: string, top: number) =>
  '<node text="' + text + '" resource-id="" class="android.widget.EditText" content-desc="" clickable="true" bounds="[0,' + top + "][100," + (top + 50) + ']" />'
writeFileSync(join(home, "ui.xml"), "<hierarchy>" + field("Name", 0) + field("City", 100) + "</hierarchy>")

const readCalls = (name: string): string[][] =>
  existsSync(join(home, name))
    ? readFileSync(join(home, name), "utf8").split("\u0001").filter(Boolean).map((call) => call.split("\0").slice(0, -1))
    : []
const KEYS: Record<string, string> = { "66": "\n", "61": "\t" }

export const device = {
  /** Arguments of every input and screenrecord run, as those programs received them. */
  calls: () => readCalls("calls"),
  /** Arguments of every local adb process. */
  adbCalls: () => readCalls("adb-calls"),
  /** What the calls enter, decoded the way Android's "input text" does it. */
  typed: () =>
    readCalls("calls")
      .filter(([, kind]) => kind === "text" || kind === "keyevent")
      .map(([, kind, value]) => (kind === "text" ? value.replaceAll("%s", " ") : KEYS[value]))
      .join(""),
  set: (name: string, content = "") => writeFileSync(join(home, name), content),
  reset: () => {
    for (const name of ["calls", "adb-calls", "canary", "input-fails", "record-fails", "clipboard", "clipboard-fails", "service"]) {
      rmSync(join(home, name), { force: true })
    }
  },
  remove: () => rmSync(home, { recursive: true, force: true }),
}

type Result = { content: { text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown> }
type Run = (args: Record<string, unknown>) => Promise<Result>

/** Collects the tools a module registers, with their input schemas applied as the MCP server would. */
export function collectTools(...registrations: ((server: McpServer) => void)[]): Record<string, Run> {
  const tools: Record<string, Run> = {}
  const server = {
    registerTool: (name: string, config: { inputSchema: Record<string, { parse: (value: unknown) => unknown }> }, run: Run) => {
      tools[name] = async (args) =>
        run(Object.fromEntries(Object.entries(config.inputSchema).map(([key, schema]) => [key, schema.parse(args[key])])))
    },
  }
  for (const register of registrations) register(server as unknown as McpServer)
  return tools
}

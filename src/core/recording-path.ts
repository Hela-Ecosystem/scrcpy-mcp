import { execAdbShell } from "./adb.js"
import { quoteShellArg } from "./device-shell.js"

export const DEFAULT_RECORDING_PATH = "/sdcard/scrcpy-mcp-recording.mp4"
export const MAX_RECORDING_SECONDS = 180
const DEFAULT_ROOTS = ["/sdcard", "/storage/emulated/0"]

function assertPlainPath(path: string, label: string): void {
  if (!path.startsWith("/") || path.length > 1024 || !/^[A-Za-z0-9._/-]+$/.test(path)) {
    throw new Error(`${label} must be an absolute device path using only letters, digits, and . _ / -`)
  }
  if (path.slice(1).split("/").some((part) => part === "" || part === "." || part === ".." || part.length > 255)) {
    throw new Error(`${label} has an empty, "." or ".." component, or one that is too long`)
  }
}

/**
 * Folders that recordings may go to. HELA_RECEPTOR_RECORDING_ROOTS adds to them,
 * colon-separated.
 */
function recordingRoots(): string[] {
  const extra = (process.env.HELA_RECEPTOR_RECORDING_ROOTS ?? "").split(":").filter(Boolean)
  for (const root of extra) assertPlainPath(root, "HELA_RECEPTOR_RECORDING_ROOTS")
  return [...DEFAULT_ROOTS, ...extra]
}

const isWithin = (root: string, path: string) => path === root || path.startsWith(`${root}/`)

/** Checks the path's text and returns the allowed root that it is in. */
export function recordingRootOf(path: string): string {
  assertPlainPath(path, "remotePath")
  if (!/[^/]\.mp4$/.test(path)) throw new Error("remotePath must end in .mp4")
  const roots = recordingRoots()
  const root = roots.filter((candidate) => path.startsWith(`${candidate}/`)).sort((a, b) => b.length - a.length)[0]
  if (!root) throw new Error(`remotePath must be inside one of: ${roots.join(", ")}`)
  return root
}

/**
 * Confirms on the device that no link takes the recording out of its root. Anything unresolved is
 * refused.
 */
export async function assertRecordingDestination(serial: string, path: string): Promise<void> {
  const root = recordingRootOf(path)
  const parent = path.slice(0, path.lastIndexOf("/"))
  const output = await execAdbShell(
    serial,
    `echo "root=$(readlink -f ${quoteShellArg(root)})"; echo "parent=$(readlink -f ${quoteShellArg(parent)})"; ` +
      `[ -d ${quoteShellArg(parent)} ] && echo folder=yes; [ -L ${quoteShellArg(path)} ] || echo link=no`
  )
  const facts = new Map(output.split(/\r?\n/).map((line) => [line.split("=", 1)[0], line.slice(line.indexOf("=") + 1)]))
  const realRoot = facts.get("root") ?? ""
  const realParent = facts.get("parent") ?? ""
  if (!/^\/[^/]/.test(realRoot) || !realParent.startsWith("/") || facts.get("folder") !== "yes") {
    throw new Error(`The folder of ${path} does not exist on the device or could not be resolved`)
  }
  if (!isWithin(realRoot, realParent) || facts.get("link") !== "no") {
    throw new Error(`${path} leads outside ${root} through a symbolic link`)
  }
}

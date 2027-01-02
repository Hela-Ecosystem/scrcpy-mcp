import { execAdbPrivate, shellCommand } from "./device-shell.js"

export const MAX_TEXT_BYTES = 64 * 1024
const ADB_CHUNK_LENGTH = 1000
const KEYS: Record<string, string> = { "\n": "66", "\t": "61" }

/** Rejects text that no entry method can deliver. Call it before touching the screen. */
export function assertTypeable(text: string): void {
  if (text.includes("\0")) throw new Error("Text cannot contain a NUL character")
  const bytes = Buffer.byteLength(text, "utf8")
  if (bytes > MAX_TEXT_BYTES) throw new Error(`Text is too long: ${bytes} bytes (max ${MAX_TEXT_BYTES})`)
}

/**
 * The `input` arguments that type the text. `input text` turns "%s" into a space, so spaces are
 * sent that way and a literal "%s" is split over two calls. It has no key events for non-ASCII
 * characters.
 */
export function adbTextSteps(text: string): string[][] {
  assertTypeable(text)
  const normalized = text.replaceAll("\r\n", "\n")
  if (/[^\x20-\x7e\n\t]/.test(normalized)) {
    throw new Error(
      "ADB can only type printable ASCII, tabs and newlines. For other text, start a scrcpy session, focus the field and use clipboard_set with paste=true."
    )
  }
  return normalized
    .split(/([\n\t])|(?<=%)(?=s)/)
    .filter(Boolean)
    .flatMap((part) =>
      KEYS[part]
        ? [["keyevent", KEYS[part]]]
        : (part.match(new RegExp(`.{1,${ADB_CHUNK_LENGTH}}`, "g")) ?? []).map((chunk) => ["text", chunk.replaceAll(" ", "%s")])
    )
}

/** Types into the focused field over ADB. Errors never contain the text. */
export async function typeTextViaAdb(serial: string, text: string): Promise<void> {
  for (const args of adbTextSteps(text)) {
    await execAdbPrivate(serial, "Typing text", shellCommand("input", args))
  }
}

/** Describes text in results and logs, which outlive the call and must not hold what was typed. */
export function describeText(text: string): string {
  return `${Buffer.byteLength(text, "utf8")} bytes`
}

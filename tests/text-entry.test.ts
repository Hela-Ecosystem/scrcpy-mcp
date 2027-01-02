import { afterAll, beforeEach, describe, expect, it } from "vitest"
import { existsSync } from "node:fs"
import { canary, collectTools, device } from "./fake-device.js"
import { quoteShellArg } from "../src/core/device-shell.js"
import { MAX_TEXT_BYTES, adbTextSteps } from "../src/core/text-entry.js"
import { registerInputTools } from "../src/tools/input.js"
import { registerShellTools } from "../src/tools/shell.js"
import { registerUiTools } from "../src/tools/ui.js"

const serial = "fake"
const tools = collectTools(registerUiTools, registerInputTools, registerShellTools)
const fill = (text: string) => tools.ui_smart_fill({ serial, textToType: text, text: "Name" })
const typingCalls = () => device.calls().filter(([, kind]) => kind === "text")
const LITERALS = [
  "$(touch " + canary + ")",
  "`touch " + canary + "`",
  "x; touch " + canary,
  "x | touch " + canary + " & touch " + canary,
  "x > " + canary,
  "'; touch " + canary + "; '",
  '"; touch ' + canary + '; "',
  "\\'; touch " + canary + " #",
  "$HOME ~ * ? [a-z] {a,b} !! \\n \\\\ it's \"quoted\"",
  "-leading --hyphens",
  "100%s and %%s, % s, %",
  "  spaces  ",
]

beforeEach(() => device.reset())
afterAll(() => device.remove())

describe("typing text over ADB", () => {
  it("delivers shell syntax as literal text in all three tools", async () => {
    for (const text of LITERALS) {
      device.reset()
      expect((await fill(text)).isError, text).toBeUndefined()
      expect(device.typed()).toBe(text)
      expect(existsSync(canary), text).toBe(false)
    }
    device.reset()
    const text = LITERALS.join(" ")
    const form = await tools.form_fill({ serial, fields: [{ label: "Name", value: text }, { label: "City", value: LITERALS[0] }] })
    expect(form.structuredContent).toEqual({ filled: 2, errors: [] })
    expect(device.typed()).toBe(text + LITERALS[0])
    device.reset()
    const typed = await tools.input_text({ serial, text })
    expect(typed.isError).toBeUndefined()
    expect(device.typed()).toBe(text)
    expect(existsSync(canary)).toBe(false)
  }, 60000)

  it("works while shell_exec is disabled", async () => {
    delete process.env.HELA_RECEPTOR_ALLOW_SHELL
    expect((await fill("plain")).structuredContent?.success).toBe(true)
    await tools.shell_exec({ serial, command: "touch " + canary }).catch(() => undefined)
    expect(existsSync(canary)).toBe(false)
  })

  it("uses key events for line breaks and tabs, and keeps the order", async () => {
    await fill("a\tb\r\nc\n")
    expect(device.calls().slice(1)).toEqual([["input", "text", "a"], ["input", "keyevent", "61"], ["input", "text", "b"], ["input", "keyevent", "66"], ["input", "text", "c"], ["input", "keyevent", "66"]])
  })

  it("presses ENTER after the text, and types nothing for an empty value", async () => {
    await tools.ui_smart_fill({ serial, textToType: "", text: "Name", pressEnter: true })
    expect(device.calls()).toEqual([["input", "tap", "50", "25"], ["input", "keyevent", "66"]])
  })

  it("refuses text it cannot deliver before touching the screen", async () => {
    const form = (value: string) => tools.form_fill({ serial, fields: [{ label: "Name", value: "fine" }, { label: "City", value }] })
    for (const text of ["nul\0", "caf\u00e9", "\u{1F600}", "bell\u0007", "x".repeat(MAX_TEXT_BYTES + 1)]) {
      for (const run of [fill, form, (value: string) => tools.input_text({ serial, text: value })]) {
        const result = await run(text)
        expect(result.isError).toBe(true)
        expect(result.content[0].text).not.toContain(text)
      }
    }
    expect(device.adbCalls()).toEqual([])
  })

  it("splits long text without losing any", () => {
    const text = ("x".repeat(999) + "%s ").repeat(30)
    const steps = adbTextSteps(text)
    expect(steps.every(([, value]) => value.length <= 3000)).toBe(true)
    expect(steps.map(([, value]) => value.replaceAll("%s", " ")).join("")).toBe(text)
  })

  it("keeps the text out of results and errors", async () => {
    const secret = "hunter2-secret"
    expect(JSON.stringify(await fill(secret))).not.toContain(secret)
    expect(JSON.stringify(await tools.input_text({ serial, text: secret }))).not.toContain(secret)
    device.set("input-fails")
    const { typeTextViaAdb } = await import("../src/core/text-entry.js")
    const error = await typeTextViaAdb(serial, secret).then(() => undefined, (reason: Error) => reason)
    expect(error?.message).toBe("Typing text failed on the device (exit code 7)")
    expect(error?.cause).toBeUndefined()
    expect(typingCalls().length).toBeGreaterThan(0)
  })
})

describe("quoteShellArg", () => {
  it("quotes once for a POSIX shell and rejects NUL", () => {
    expect(quoteShellArg("")).toBe("''")
    expect(quoteShellArg("it's")).toBe("'it'\\''s'")
    expect(() => quoteShellArg("a\0b")).toThrow(/NUL/)
  })
})

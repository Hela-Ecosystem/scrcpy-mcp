import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest"
import { collectTools, device } from "./fake-device.js"
import { registerClipboardTools } from "../src/tools/clipboard.js"

const session = vi.hoisted(() => ({ active: false, get: vi.fn(), set: vi.fn() }))
vi.mock("../src/core/scrcpy.js", () => ({
  hasActiveSession: () => session.active,
  getClipboardViaScrcpy: session.get,
  setClipboardViaScrcpy: session.set,
}))

const serial = "fake"
const secret = "otp-\u00e9-918273"
const forms = [secret, Buffer.from(secret).toString("base64"), Buffer.from(secret).toString("hex"), "918273"]
const tools = collectTools(registerClipboardTools)
let logged: string[]

beforeEach(() => {
  device.reset()
  session.active = false
  session.get.mockReset()
  session.set.mockReset()
  logged = []
  for (const method of ["error", "log", "warn", "info", "debug"] as const) {
    vi.spyOn(console, method).mockImplementation((...parts) => void logged.push(parts.join(" ")))
  }
})
afterEach(() => vi.restoreAllMocks())
afterAll(() => device.remove())

const expectNoSecret = (...values: unknown[]) => {
  const text = [...logged, ...values.map((value) => JSON.stringify(value))].join("\n")
  for (const form of forms) expect(text).not.toContain(form)
}

it("logs only the size of a clipboard dump it cannot parse", async () => {
  const dump = "Parcel(" + secret + " " + forms[2] + ")"
  device.set("service", dump)
  const result = await tools.clipboard_get({ serial })
  expect(result.isError).toBe(true)
  expect(logged.join()).toContain(Buffer.byteLength(dump) + " bytes")
  expectNoSecret(result)
})

it("keeps clipboard text out of diagnostics when scrcpy and ADB fail", async () => {
  session.active = true
  session.get.mockRejectedValue(new Error("socket dropped " + secret))
  session.set.mockRejectedValue(new Error("socket dropped " + secret))
  device.set("clipboard-fails")
  const results = [await tools.clipboard_get({ serial }), await tools.clipboard_set({ serial, text: secret })]
  expect(results.every((result) => result.isError)).toBe(true)
  expect(logged.length).toBeGreaterThan(0)
  expectNoSecret(...results)
})

it("reports status, source and byte length after setting the clipboard", async () => {
  const viaAdb = await tools.clipboard_set({ serial, text: secret })
  expect(viaAdb.structuredContent).toMatchObject({ success: true, source: "adb" })
  session.active = true
  const viaScrcpy = await tools.clipboard_set({ serial, text: secret, paste: true })
  expect(session.set).toHaveBeenCalledWith(serial, secret, true)
  expect(viaScrcpy.structuredContent).toMatchObject({ success: true, source: "scrcpy" })
  for (const result of [viaAdb, viaScrcpy]) expect(result.structuredContent?.message).toContain("13 bytes")
  expectNoSecret(viaAdb, viaScrcpy)
})

it("still returns the clipboard to the caller who asked for it", async () => {
  await tools.clipboard_set({ serial, text: secret })
  expect((await tools.clipboard_get({ serial })).structuredContent).toEqual({ content: secret, source: "adb" })
  session.active = true
  session.get.mockResolvedValue(secret)
  expect((await tools.clipboard_get({ serial })).structuredContent).toEqual({ content: secret, source: "scrcpy" })
  expectNoSecret()
})

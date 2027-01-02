import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { canary, collectTools, device, home } from "./fake-device.js"
import { recordingRootOf } from "../src/core/recording-path.js"
import { registerVisionTools } from "../src/tools/vision.js"

const serial = "fake"
const tools = collectTools(registerVisionTools)
const start = (args: Record<string, unknown>) => tools.screen_record_start({ serial, ...args })
const storage = join(home, "storage")
const alias = join(home, "alias")
const recordings = () => device.calls().filter(([name]) => name === "screenrecord")

mkdirSync(join(storage, "movies"), { recursive: true })
mkdirSync(join(home, "outside"))
symlinkSync(storage, alias)
symlinkSync(join(home, "outside"), join(storage, "escape"))
symlinkSync(join(storage, "movies"), join(storage, "inner"))
symlinkSync(join(home, "outside", "target.mp4"), join(storage, "leaf.mp4"))
symlinkSync(join(home, "missing"), join(storage, "dangling"))

beforeEach(() => {
  device.reset()
  process.env.HELA_RECEPTOR_RECORDING_ROOTS = alias + ":" + join(home, "absent")
  vi.spyOn(console, "error").mockImplementation(() => undefined)
})
afterEach(async () => {
  await tools.screen_record_stop({ serial })
  vi.restoreAllMocks()
})
afterAll(() => device.remove())

describe("recording path", () => {
  it("allows the shared storage folders and configured roots", () => {
    expect(recordingRootOf("/sdcard/scrcpy-mcp-recording.mp4")).toBe("/sdcard")
    expect(recordingRootOf("/storage/emulated/0/Movies/a-b_c.1.mp4")).toBe("/storage/emulated/0")
    expect(recordingRootOf(alias + "/a.mp4")).toBe(alias)
    process.env.HELA_RECEPTOR_RECORDING_ROOTS = "relative"
    expect(() => recordingRootOf("/sdcard/a.mp4")).toThrow(/HELA_RECEPTOR_RECORDING_ROOTS/)
  })

  it("refuses anything else before running adb", async () => {
    for (const path of [
      "", "a.mp4", "sdcard/a.mp4", "/a.mp4", "/data/local/tmp/a.mp4", "/sdcard-other/a.mp4", "/sdcard", "/sdcard/", "/sdcard/a.txt", "/sdcard/.mp4",
      "/sdcard/../data/a.mp4", "/sdcard/./a.mp4", "/sdcard//a.mp4", "//sdcard/a.mp4", "C:\\a.mp4", "\\\\host\\a.mp4", "/sdcard/a b.mp4",
      "/sdcard/$(touch " + canary + ").mp4", "/sdcard/a;touch " + canary + ";.mp4", "/sdcard/a\n.mp4", "/sdcard/a\0.mp4", "/sdcard/caf\u00e9.mp4",
      "/sdcard/" + "x".repeat(300) + ".mp4", "/sdcard/" + "x/".repeat(600) + "a.mp4",
    ]) {
      expect((await start({ remotePath: path })).isError, JSON.stringify(path)).toBe(true)
    }
    for (const duration of [0, -1, 1.5, 181, Number.NaN, Number.POSITIVE_INFINITY, "5; reboot"]) {
      await expect(start({ duration }), String(duration)).rejects.toThrow()
    }
    expect(device.adbCalls()).toEqual([])
    expect(existsSync(canary)).toBe(false)
  })

  it("refuses links out of the root and folders it cannot resolve", async () => {
    for (const path of ["escape/a.mp4", "leaf.mp4"]) expect((await start({ remotePath: join(alias, path) })).content[0].text).toMatch(/symbolic link/)
    for (const path of ["dangling/a.mp4", "missing/a.mp4"]) expect((await start({ remotePath: join(alias, path) })).content[0].text).toMatch(/does not exist/)
    expect((await start({ remotePath: join(home, "absent", "a.mp4") })).content[0].text).toMatch(/does not exist/)
    expect(recordings()).toEqual([])
  })
})

describe("recording lifecycle", () => {
  it("sends one quoted command, refuses a second start, and pulls the file after stop", async () => {
    const remotePath = join(alias, "inner", "a.mp4")
    const [first, second] = await Promise.all([start({ remotePath, duration: 30 }), start({ remotePath })])
    expect(first.structuredContent).toMatchObject({ success: true, remotePath })
    expect(second.structuredContent).toMatchObject({ success: false })
    expect((await start({ remotePath })).structuredContent).toMatchObject({ success: false })
    expect(recordings()).toEqual([["screenrecord", "--time-limit", "30", remotePath]])
    expect(device.adbCalls().at(-1)).toEqual(["adb", "-s", serial, "shell", "screenrecord '--time-limit' '30' '" + remotePath + "'"])

    writeFileSync(join(storage, "movies", "a.mp4"), "video")
    const localPath = join(home, "pulled.mp4")
    expect((await tools.screen_record_stop({ serial, pullToHost: true, localPath })).structuredContent).toMatchObject({ success: true, localPath })
    expect(existsSync(localPath)).toBe(true)
    expect((await tools.screen_record_stop({ serial })).structuredContent).toMatchObject({ success: false })
  })

  it("reports a recording that fails at once and can start again", async () => {
    const remotePath = join(alias, "a.mp4")
    device.set("record-fails")
    const failed = await start({ remotePath })
    expect(failed.isError).toBe(true)
    expect(failed.content[0].text).toMatch(/Unable to open file/)
    device.reset()
    expect((await start({ remotePath })).structuredContent).toMatchObject({ success: true })
  })
})

import { spawn, ChildProcess } from "child_process"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { registerEnvTool } from "../envelope.js";
import { z } from "zod"
import { execAdb, execAdbRaw, resolveSerial } from "../core/adb.js"
import { ADB_PATH } from "../core/constants.js"
import { shellCommand } from "../core/device-shell.js"
import {
  DEFAULT_RECORDING_PATH,
  MAX_RECORDING_SECONDS,
  assertRecordingDestination,
  recordingRootOf,
} from "../core/recording-path.js"
import { getSession, getLatestFrame } from "../core/scrcpy.js"

interface RecordingSession {
  proc: ChildProcess;
  remotePath: string;
}

const recordingSessions: Map<string, RecordingSession> = new Map();
const startingRecordings = new Set<string>();
const EARLY_EXIT_MS = 1000;

/**
 * Waits until screenrecord has outlived the errors it reports at once, such as a path it cannot
 * write.
 */
function recordingStarted(proc: ChildProcess, serial: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let output = "";
    let timer: NodeJS.Timeout | undefined;
    proc.stderr?.on("data", (data) => {
      output = (output + data).slice(0, 500);
      console.error(`[screenrecord ${serial}] ${data}`);
    });
    proc.stdout?.resume();
    proc.once("spawn", () => { timer = setTimeout(resolve, EARLY_EXIT_MS); });
    proc.on("error", (error) => { clearTimeout(timer); reject(error); });
    proc.once("close", (code) => {
      clearTimeout(timer);
      reject(new Error(output.trim() || `screenrecord ended at once with exit code ${code}`));
    });
  });
}

export function registerVisionTools(server: McpServer) {
  registerEnvTool(server, 
    "screenshot",
    {
      description: "Take a screenshot of the Android device screen. Returns the image as base64.",
      inputSchema: {
        serial: z.string().optional().describe("Device serial number"),
      },
      outputSchema: {
        mimeType: z.string().describe("MIME type of the returned image"),
        encoding: z.string().describe("Encoding of the image data in the content block"),
        source: z.string().describe("Capture path used (scrcpy frame or adb screencap)"),
      },
      annotations: {
        title: "Screenshot",
        readOnlyHint: true,
        openWorldHint: true,
      },
    },
    async ({ serial }) => {
      const s = await resolveSerial(serial);

      const session = getSession(s);
      if (session && session.controlSocket && !session.controlSocket.destroyed) {
        const frame = getLatestFrame(s);
        if (frame && frame.length > 0) {
          return {
            content: [
              {
                type: "image" as const,
                data: frame.toString("base64"),
                mimeType: "image/jpeg",
              },
            ],
            structuredContent: { mimeType: "image/jpeg", encoding: "base64", source: "scrcpy" },
          };
        }
      }

      const pngBuffer = await execAdbRaw(["-s", s, "exec-out", "screencap", "-p"]);

      return {
        content: [
          {
            type: "image" as const,
            data: pngBuffer.toString("base64"),
            mimeType: "image/png",
          },
        ],
        structuredContent: { mimeType: "image/png", encoding: "base64", source: "adb" },
      };
    }
  );

  registerEnvTool(server, 
    "screen_record_start",
    {
      description: "Start recording the screen. Recording continues until screen_record_stop is called.",
      inputSchema: {
        serial: z.string().optional().describe("Device serial number"),
        remotePath: z
          .string()
          .optional()
          .default(DEFAULT_RECORDING_PATH)
          .describe("Path on device to save recording: an .mp4 in an existing folder under /sdcard or /storage/emulated/0"),
        duration: z
          .number()
          .int()
          .min(1)
          .max(MAX_RECORDING_SECONDS)
          .optional()
          .describe("Max recording duration in whole seconds, 1 to 180 (the device limit)"),
      },
      outputSchema: {
        success: z.boolean().describe("Whether recording was started"),
        message: z.string().describe("Human-readable status message"),
        remotePath: z.string().optional().describe("Path on the device where the recording is saved"),
      },
      annotations: {
        title: "Start Screen Recording",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ serial, remotePath, duration }) => {
      const refuse = (message: string) => ({
        content: [{ type: "text" as const, text: message }],
        isError: true as const,
      });

      let s: string;
      try {
        recordingRootOf(remotePath);
        s = await resolveSerial(serial);
      } catch (error) {
        return refuse((error as Error).message);
      }

      if (recordingSessions.has(s) || startingRecordings.has(s)) {
        const message = `Recording already in progress for device ${s}`;
        return {
          content: [{ type: "text" as const, text: message }],
          structuredContent: { success: false, message },
        };
      }

      startingRecordings.add(s);
      try {
        await assertRecordingDestination(s, remotePath);
        const limit = duration === undefined ? [] : ["--time-limit", String(duration)];
        const proc = spawn(ADB_PATH, ["-s", s, "shell", shellCommand("screenrecord", [...limit, remotePath])]);
        await recordingStarted(proc, s);

        recordingSessions.set(s, { proc, remotePath });
        proc.once("close", () => {
          if (recordingSessions.get(s)?.proc === proc) recordingSessions.delete(s);
        });
      } catch (error) {
        return refuse(`Failed to start recording on device ${s}: ${(error as Error).message}`);
      } finally {
        startingRecordings.delete(s);
      }

      const message = `Recording started on device ${s}. Will save to ${remotePath}`;
      return {
        content: [{ type: "text" as const, text: message }],
        structuredContent: { success: true, message, remotePath },
      };
    }
  );

  registerEnvTool(server, 
    "screen_record_stop",
    {
      description: "Stop screen recording and optionally pull the file to the host.",
      inputSchema: {
        serial: z.string().optional().describe("Device serial number"),
        pullToHost: z
          .boolean()
          .optional()
          .default(false)
          .describe("Pull the recording to the host machine"),
        localPath: z
          .string()
          .optional()
          .describe("Local path to save recording (only if pullToHost is true)"),
      },
      outputSchema: {
        success: z.boolean().describe("Whether recording was stopped"),
        message: z.string().describe("Human-readable status message"),
        localPath: z.string().optional().describe("Host path the recording was pulled to, if requested"),
      },
      annotations: {
        title: "Stop Screen Recording",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ serial, pullToHost, localPath }) => {
      const s = await resolveSerial(serial);

      const session = recordingSessions.get(s);
      if (!session) {
        const message = `No recording in progress for device ${s}`;
        return {
          content: [{ type: "text" as const, text: message }],
          structuredContent: { success: false, message },
        };
      }

      const { proc, remotePath } = session;
      recordingSessions.delete(s);

      proc.kill("SIGINT");

      await Promise.race([
        new Promise<void>((resolve) => proc.once("close", () => resolve())),
        new Promise<void>((resolve) => setTimeout(resolve, 2000)),
      ]);

      if (pullToHost) {
        const targetPath = localPath || `./recording-${s}.mp4`;
        try {
          await execAdb(["-s", s, "pull", remotePath, targetPath]);
          const message = `Recording stopped and saved to ${targetPath}`;
          return {
            content: [{ type: "text" as const, text: message }],
            structuredContent: { success: true, message, localPath: targetPath },
          };
        } catch (error) {
          const err = error as Error;
          return {
            content: [
              {
                type: "text" as const,
                text: `Failed to pull recording from ${remotePath} to ${targetPath}: ${err.message}`,
              },
            ],
            isError: true as const,
          };
        }
      }

      const message = `Recording stopped. File saved on device at ${remotePath}`;
      return {
        content: [{ type: "text" as const, text: message }],
        structuredContent: { success: true, message },
      };
    }
  );
}

## [3.0.7] - 2027-01-02

### Security
- `ui_smart_fill`, `form_fill` and `input_text` send text to the device shell as one quoted argument. Text such as `$(...)` was executed on the device even with `shell_exec` disabled. (`scrcpy-mcp#32`)
- `screen_record_start` accepts only an `.mp4` in an existing folder under `/sdcard` or `/storage/emulated/0`, checks links on the device, and quotes the command. (`scrcpy-mcp#32`)
- Clipboard content no longer reaches the log, and typed or copied text is no longer repeated in results and errors; they give its size in bytes. (`scrcpy-mcp#33`)

### Changed
- Over ADB, text with non-ASCII or control characters is refused before the screen is touched. Use `clipboard_set` with `paste=true` in a scrcpy session. Text is limited to 64 KiB.
- `screen_record_start` takes a `duration` of 1 to 180 whole seconds and reports an error when the recording fails at once, instead of success. It takes about a second longer to return.

### Added
- `HELA_RECEPTOR_RECORDING_ROOTS`: more device folders that recordings may go to.

### Fixed
- A literal `%s` is typed as such instead of as a space.
- A recording that ends late no longer removes the entry of the one started after it.

## [3.0.6] - 2026-11-19

### Changed
- npm audit fix clears one moderate advisory; device behaviour unchanged.

## [3.0.5] - 2026-11-18

### Fixed
- Use the shared server version as the package version fallback and guard it against package.json drift.

## [3.0.4] - 2026-11-18

### Fixed
- The device message parser only understood clipboard frames (type 0) and treated the SET_CLIPBOARD acknowledgement (type 1, uint64 sequence) as unknown, resetting the buffer and desynchronising later reads. The parser is now a pure `consumeDeviceMessages` function covering both frame types, with unit tests.

## [3.0.3] - 2026-11-18

### Fixed
- The hardware integration harness spawned `dist/index.js`, an entrypoint that never existed, so `npm run test:integration` always failed with `Connection closed` and device validation could not run at all. It now spawns `dist/server.js`, matching the supported entrypoint.
- `clipboard_get` on Android 10+ requires the scrcpy transport; the ADB fallback returns opaque bytes. The integration test now runs through an active session and documents the platform limit instead of asserting the fallback.

### Added
- Hardware coverage for the UI hierarchy, element discovery, app lifecycle, rotation and screen recording, verified on a Pixel 8 (18 integration tests).

# Changelog

All notable changes to this project.

## [3.0.2] - 2026-11-18

### Fixed
- Report missing host binaries and scrcpy server at startup.
- Clarify that HeLa profile restrictions override `HELA_RECEPTOR_ALLOW_SHELL`.

## [3.0.1] - 2026-11-13

### Changed
- Updated runtime dependencies, restored upstream notices, and synchronized canonical documentation.

## [3.0.0] - 2026-10-31

### Changed
- **Version reset to 3.0.0** — per-server version metadata baseline reset (Phase 7). All `package.json`, MCP `ServerInfo.version`, and HTTP metadata now report `3.0.0`. This is a metadata/interface baseline reset; for `hela-plastid` it is not an upgrade from the previous `4.2.0` advert.

# Changelog

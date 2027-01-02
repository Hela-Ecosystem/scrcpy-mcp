# Text Input

## Method Comparison

| Method | Tool | Best for |
|--------|------|----------|
| scrcpy inject | `input_text(text)` | Unicode, emoji, any character. Fastest. |
| ADB input text | `input_text(text)` (fallback) | Printable ASCII, tabs and newlines. Sent literally. |
| Clipboard paste | `clipboard_set(text, paste=true)` | Long texts, complex Unicode. Bypasses keyboard entirely. |
| Smart fill | `ui_smart_fill(textToType, ...)` | Combines: find element → tap → type → optional Enter. |

## Recommended: ui_smart_fill

Collapses 3-4 steps into one:

```
ui_smart_fill(
  textToType="Hello World",
  resourceId="com.whatsapp:id/entry",
  pressEnter=false
)
```

Internally: finds element → taps it → waits 500ms for keyboard → types the text via ADB.

## scrcpy Text Injection (input_text)

When a session is active, `input_text` uses the scrcpy `INJECT_TEXT` control message.
- Handles full Unicode including emoji and CJK characters.
- Does **not** require the keyboard to be visible.
- Max 300 bytes per call; longer text is typed via ADB, which takes ASCII only.

When no session is active, falls back to `adb shell input text`, which takes ASCII only (see below).

## Clipboard Paste Strategy

Best for long text or when keyboard injection fails:

```
clipboard_set(text="A very long paragraph...", paste=true)
```

`paste=true` sets the clipboard AND immediately simulates a paste action (Ctrl+V equivalent) in one call. Requires active session.

Without session:
```
clipboard_set(text="...")          # sets clipboard via ADB
key_event(keycode="ENTER")         # or tap send manually
```

## Pressing Enter / Submit

After typing, submit with:
- `ui_smart_fill(..., pressEnter=true)` — built-in
- `key_event(keycode="ENTER")` — keycode 66
- `ui_tap_element(resourceId="com.whatsapp:id/send")` — tap the send button

## ADB Text Rules (no-session fallback and `ui_smart_fill`/`form_fill`)

- Text is sent literally: quotes, `$`, backticks and `%s` need no escaping. Pass the raw string.
- Only printable ASCII, tabs and newlines can be typed. A newline presses ENTER, a tab presses TAB.
- Other text is refused before the screen is touched. Focus the field and use `clipboard_set(text, paste=true)` with a session.
- At most 64 KiB per call.

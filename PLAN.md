# Hairclip — Plan

A wearable digital hairclip. Firmware runs on a Waveshare ESP32-S3-LCD-1.47B. A phone web app (PWA) creates content and sends it over Bluetooth LE. One owner only.

## 1. Hardware facts (confirmed)

Sources: the Waveshare wiki page, the `ESP32-S3-LCD-1.47B_schematic_diagram.pdf` schematic and the `ESP32-S3-LCD-1.47B-Demo.zip` Arduino examples.

| Function | GPIO / value | Source |
|---|---|---|
| LCD MOSI / SCLK / CS / DC / RST | 45 / 40 / 42 / 41 / 39 | wiki, demo, schematic |
| LCD backlight | 46, PWM drives NMOS Q4 (high = on). Demo: 1 kHz, 10-bit | demo, schematic |
| LCD panel | ST7789, 172×320, colour inversion ON (0x21), **X offset 34**, Y offset 0, demo SPI 80 MHz | demo `Display_ST7789.h/.cpp` |
| LCD TE (tearing) pin | **not connected** | schematic |
| BOOT button | GPIO0, active low, 10k pull-up | demo `Button_Driver.h`, schematic |
| Battery sense | GPIO1 (ADC1_CH0). Divider 200k/100k 1% (×3). Demo correction factor 0.992857 | schematic, demo `BAT_Driver` |
| Charger | ETA6098. STAT only drives the LED: **the MCU cannot read charging state or USB presence** | schematic |
| IMU QMI8658 | SDA 48, SCL 47, address 0x6B (demo also lists 0x6A). Not needed by this project | demo, schematic |
| RGB LED WS2812B | GPIO38. Set to black at boot so it never lights | wiki, schematic |
| TF card | 14/15/16/17/18/21. Not used | wiki |
| Flash / PSRAM | 16 MB W25Q128 (QIO); ESP32-S3R8 = 8 MB **octal** PSRAM | schematic |
| Power | No power switch and no power-hold latch. A battery always powers the board through Q1 | schematic |

Every value goes in `firmware/include/config.h`, along with its source. Values I could not fully confirm are listed in §8.

## 2. Repository layout

```
/PLAN.md  /PROTOCOL.md  /README.md
/shared/test-vectors/        JSON vectors (CRC32, container, chunk frames) used by both test suites
/web/                        Vite + TypeScript PWA
/firmware/                   PlatformIO project
/.github/workflows/pages.yml builds /web and deploys it to GitHub Pages
```

## 3. Web app architecture

- **Vanilla TypeScript, no UI framework.** The only dependencies are `vite`, `typescript` and `vitest` (dev). GIF decoding uses the browser's WebCodecs `ImageDecoder`, which Chrome on Android supports. JPEG/PNG encoding uses `canvas.toBlob`. I'll write the service worker by hand: precache the build output, cache-first. Fonts are a few self-hosted OFL fonts, so text works offline. Emoji come from the system font.
- **Screens** (bottom tab bar): **Clip** (live clip preview, connection, now playing) · **Create** (Photo, GIF, Draw, Pixel, Text) · **Library** (with a Playlist tab) · **Settings**.
- **Pipeline:** editor → `render()` → a `Container` (bytes) → **Preview** (decode the real bytes, quantise to RGB565 and play in a clip-shaped frame with the same timing as the device) → Send. The preview plays the exact bytes the clip will receive, which keeps it accurate.
- **Transport interface:**
  ```ts
  interface Transport {
    connect(): Promise<void>; disconnect(): Promise<void>;
    request(cmd: ControlMsg): Promise<StatusMsg>;
    sendFile(bytes: Uint8Array, meta, onProgress, signal: AbortSignal): Promise<void>;
    onStatus(cb): Unsubscribe; readonly state: 'disconnected'|'connecting'|'pairing'|'ready';
  }
  ```
  - `BleTransport`: Web Bluetooth.
  - `MockTransport`: a TypeScript **device simulator**. It runs the same protocol state machine at byte level: it reassembles chunks, checks CRC, validates the container, and stores files and settings in IndexedDB. It renders to the on-screen simulated clip, so the protocol code is exercised before the hardware arrives. A debug toggle can simulate dropped connections and lost chunks.
- **Storage (IndexedDB):** `items` (editable original, i.e. source image/GIF bytes plus editor state; rendered container; thumbnail; name; favourite; order) and `settings`. The app library is the source of truth. The clip holds the rendered copies, keyed by a 32-bit item id.
- **No Web Bluetooth:** a friendly screen. On Android: "Open in Chrome" and turn on Bluetooth and Nearby devices. On iPhone: "Install Bluefy". The app still opens in simulated-clip mode.

### Content rules
- Canvas sizes: portrait 172×320 or landscape 320×172. The orientation setting picks the size new content is made at. If an item's orientation doesn't match the screen, the clip shows it centred and letterboxed.
- Photo and GIF → JPEG frames (baseline, quality chosen to fit the budget). Draw and pixel art → PNG frames. Pixel art is scaled up in the browser with nearest-neighbour at an **integer** factor to full size. Grids: 17×32 (×10), 21×40 (×8), 43×80 (×4), 86×160 (×2), with a thin background border where the ratio isn't exact. PNG compresses large blocks well.
- Text: static, blink and rainbow are short frame animations (blink is 2 frames, rainbow about 12 hue-shifted frames). **Scroll** is one long PNG strip (max 8192 px wide) with a speed field. The clip scrolls it.
- Frame cap: the app computes it from the clip's reported free space and a per-item limit (≤ 2 MB, ≤ 300 frames). The trim UI shows the size before sending.

## 4. Content container (`.hcl`, version 1)

All values little-endian.
```
Header (32 bytes)
  0  magic "HCL1"           4
  4  version u8 = 1         1
  5  kind u8   0=still 1=anim 2=scroll
  6  codec u8  1=JPEG 2=PNG
  7  flags u8  bit0=loop
  8  width u16, 10 height u16
  12 frame_count u16        (scroll: 1)
  14 scroll_speed u16       px/s (scroll only)
  16 bg_rgb565 u16
  18 reserved[10] = 0
  28 header_crc32 u32       CRC of bytes 0..27
Frame table: frame_count × { offset u32, size u32, duration_ms u16, reserved u16 }
Frame data
```
The device rejects any of these: bad magic or version, unknown kind or codec, a still/anim size that isn't 172×320 or 320×172, a scroll strip whose height isn't 172 or 320 or whose width is > 8192, frame_count of 0 or > 300, a duration under 20 ms or over 60 s, a frame that overlaps the table or runs past EOF, or a frame that doesn't start with a JPEG/PNG signature. Before decoding, it checks that the decoded size matches the header.

## 5. BLE protocol (full detail in PROTOCOL.md)

One custom service, three characteristics. **All of them require an encrypted, authenticated (MITM) link** (`READ_ENC|READ_AUTHEN|WRITE_ENC|WRITE_AUTHEN`).

| Char | Props | Use |
|---|---|---|
| Control | write (with response) | Small TLV commands: `HELLO`, `BEGIN_UPLOAD{item_id,size,crc32}`, `END_UPLOAD`, `CANCEL`, `LIST`, `DELETE`, `SHOW`, `SET_PLAYLIST{ids,duration,shuffle}`, `GET/SET_SETTINGS`, `GET_INFO` |
| Data | write without response | `[seq u16][payload]`. Payload ≤ (ATT MTU − 3 − 2) |
| Status | notify + read | Replies and events: `INFO{fw, mtu, free, total, battery_mv}`, `ACK{next_seq}`, `NAK{expected_seq}`, `PROGRESS`, `DONE`, `ERROR{code}` |

- **MTU:** Web Bluetooth can't read the MTU, so the device reports its negotiated MTU in `INFO` and the app sizes chunks from that.
- **Flow control:** a sliding window of 8 chunks. The device sends `ACK{next_seq}` every 4 chunks. A gap triggers `NAK{expected}` and the app goes back to that chunk (go-back-N). If there's no ACK for 3 s, the app resends from the last acknowledged chunk. After 3 failed retries, or 15 s with no data on the device side, the transfer aborts.
- **Integrity:** a CRC32 (IEEE) of the whole file, sent in `BEGIN_UPLOAD`. The device streams chunks to `/tmp/up.part`. At `END_UPLOAD` it re-reads the file, checks size and CRC, validates the container, then `rename()`s it to `/items/<id>.hcl`. LittleFS rename is atomic, so a dropped connection leaves the old file intact. Leftover `/tmp` files are deleted at boot.
- **Cancel:** the app sends `CANCEL` (or the link drops), and the device deletes the temp file.

## 6. Firmware architecture

- **Platform:** PlatformIO with the **pioarduino** platform (Arduino-ESP32 3.x / ESP-IDF 5.x). The Waveshare demo requires Arduino core ≥ 3.0.2, and the official PlatformIO platform stops at Arduino 2.x. Pinned: pioarduino 55.03.313 (Arduino-ESP32 3.3 / ESP-IDF 5.5), LovyanGFX 1.3.2, NimBLE-Arduino 2.6.1.
- **Board:** `esp32-s3-devkitc-1` with overrides: 16 MB flash, `qio_opi` (octal PSRAM), USB-CDC on boot.
- **Partitions (16 MB):** nvs 24K · phy 4K · factory app 3 MB · **littlefs ≈ 12.9 MB** · coredump 64K. There's no OTA, because Wi-Fi is never used and updates happen over USB.
- **Modules:** `display` (LovyanGFX panel config, a full-frame back buffer in PSRAM, a 172×320 RGB565 sprite, push the whole frame in one go) · `container` (parse and validate; shared with the native tests) · `player` (decode the current frame into the back buffer with LovyanGFX's built-in TJpgDec/pngle, wait out the frame's duration, push. Scroll decodes the strip once into PSRAM and pushes windows of it) · `storage` (LittleFS, atomic writes, playlist/state) · `settings` (NVS Preferences) · `ble` (NimBLE service, security, transfer state machine) · `buttons` (debounced short/double/long-press on GPIO0) · `power` · `serial_cmd` (a test console: `info`, `ls`, `show <id>`, `next`, `rm <id>`, `bright`, `orient`, `put <id> <size> <crc>` followed by raw bytes, `ble`, `pair`, `sleep`, `erase yes`; type `help`).
- **Behaviour:**
  - At boot: restore settings and the last item. If there's no content, play a built-in default animation.
  - Bluetooth is on for 3 min after boot, then turns off when idle. A double press turns it on for 3 min. An open connection keeps it on. The app disconnects after 5 min of no use.
  - BOOT short press: next item. Hold 5 s: **pairing mode** (Bluetooth on, new pairing allowed for 3 min). Hold 15 s: **erase** bonds, content and settings. Past 5 s the screen shows a countdown ("release now to pair / keep holding to erase 10…1").
  - Brightness defaults to 40% and is capped at 80% (config). Sleep timer: after N minutes the clip goes into deep sleep, and BOOT wakes it (this acts as a reboot that restores the last item). "Screen off" in Settings does the same immediately.
  - Between frames: `delay()` when Bluetooth is on. When it's off and the clip runs on battery, light sleep with timer + GPIO0 wake (`POWER_LIGHT_SLEEP` flag). It's skipped while a USB host is connected, while the battery reading says USB power, during the first 30 s after boot, and while the button is busy or an overlay is up. The backlight PWM runs on LEDC with the RC_FAST clock and keep-alive, so it doesn't flicker in light sleep, and it's held low in deep sleep. The CPU runs at 160 MHz. Wi-Fi is never started.
  - Battery: millivolts from GPIO1 ×3 × correction, averaged. It's reported to the app as volts plus a rough percentage. `LOW_BATTERY_SHUTDOWN` is **0 by default**.

### Security ("only she can use it")
- NimBLE: `setSecurityAuth(bond=true, mitm=true, sc=true)`, IO capability `DisplayOnly`. During a pairing window the passkey is a fresh `esp_random() % 1000000`, shown large on the clip.
- **Pairing window** is open only when there are no bonds (first setup) or for 3 min after a 5 s BOOT hold. Outside the window:
  1. No passkey is shown, so a MITM pairing can't complete.
  2. In `onAuthenticationComplete`, if the peer isn't an already-bonded identity, the device deletes any new bond and disconnects.
  3. If a connection doesn't reach authenticated encryption within 10 s, it's dropped (90 s while a pairing code is on screen, to give her time to type it). A pairing attempt outside the window is dropped immediately.
  4. Every characteristic requires authenticated encryption, so nothing is readable or writable before that.
- A successful pairing in the window deletes every other bond and closes the window, so it's always one phone. The notification descriptor (CCCD) also requires authenticated encryption.
- Outside the Bluetooth window the NimBLE stack is de-initialised, so the radio is completely off.
- Factory reset (15 s hold) erases bonds. The guide tells her to "Forget" the clip in Android Bluetooth settings afterwards.

## 7. Testing

- **Shared vectors** (`/shared/test-vectors/*.json`): CRC32 inputs and outputs, sample containers (valid, plus ~15 malformed cases with the expected error), and chunk framing. A small Node script generates `firmware/test/vectors.h` from the JSON.
- **Web:** Vitest for CRC, the container encoder and decoder, chunking/windowing (including loss and NAK) and MockTransport end-to-end.
- **Firmware:** PlatformIO `native` env + Unity for the same CRC, container validator and chunk reassembler. Pure C++ with no Arduino headers, so it runs on the PC. Then `pio run -e hairclip` must compile cleanly.
- Every milestone gets committed with its tests passing. The README separates **tested here** from **needs the real board**.

## 8. Risks and open items

1. **Toolchain not installed:** Python and PlatformIO are missing on this PC (Node 26 and git are present). M4 needs Python + PlatformIO, and the `native` tests need a host C++ compiler (MinGW/MSYS2 g++). Installing them needs your OK.
2. **Arduino 3 on PlatformIO** comes from the community pioarduino platform. If it causes trouble, I'll fall back to the official espressif32 6.x (Arduino 2.0.17), as long as NimBLE-Arduino 2.x still builds there.
3. **Tearing:** without a TE pin I can't sync to the panel's refresh. Whole-frame pushes from PSRAM at 80 MHz (~11 ms per frame) keep tearing small, but fast motion may still show a slight tear.
4. **Android pairing UX:** Chrome triggers the Android passkey dialog on the first protected read. Sometimes the first access fails before bonding completes, so the app retries once. Chrome needs the "Nearby devices" permission. She'll pick the clip from Chrome's chooser on each visit, because the remembered-device API is still behind a flag.
5. **Battery:** the divider is confirmed, but the % curve and the 0.992857 factor need calibrating on her cell. The clip can't tell whether it's charging or on USB, so readings on USB are meaningless and the app shows "on USB?" above ~4.25 V.
6. **No power switch:** "off" is deep sleep (~tens of µA plus the LDO's quiescent current), so a battery left for weeks will drain. Worth a physical switch when you add the battery.
7. **Unconfirmed, will go in config.h:** the best SPI clock (demo uses 80 MHz, I'll start at 40 MHz and raise it on hardware), the QMI8658 address (0x6B vs 0x6A, unused), whether colour order is RGB or BGR (demo implies RGB), and the panel orientation and flip direction.
8. **GPIO0 is a strapping pin.** Holding BOOT while pressing RESET or plugging in enters download mode. The guide will say so.
9. **JPEG decoding:** TJpgDec handles baseline only, which `canvas.toBlob` produces. Large GIFs may hit the frame cap, and the trim UI handles that.

## 9. Milestones
M1 web shell, MockTransport + simulated clip, container/CRC/chunking + tests, photo editor, preview & send ·
M2 draw, pixel art, text, GIF ·
M3 library, playlist, settings, PWA/offline, Pages workflow ·
M4 firmware display, container, LittleFS, player, serial test commands, native tests, compile ·
M5 BLE service, pairing/bonding rules, transfer, BleTransport ·
M6 power saving, polish, README + her one-page guide + hardware checklist.

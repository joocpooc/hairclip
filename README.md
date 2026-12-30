# Hairclip

A wearable digital hairclip: a Waveshare **ESP32-S3-LCD-1.47B** (172×320 screen) plus a phone web app that sends it photos, GIFs, drawings, pixel art and text over Bluetooth.

- `web/` is the phone app (Vite + TypeScript PWA, offline-capable, no backend). It's deployed to GitHub Pages.
- `firmware/` is the clip (PlatformIO, Arduino-ESP32 3.3, LovyanGFX, NimBLE-Arduino, LittleFS).
- `shared/` holds the test vectors used by both the TypeScript and C++ tests.
- [PLAN.md](PLAN.md) covers the architecture, [PROTOCOL.md](PROTOCOL.md) the BLE protocol and file format, and [GUIDE.md](GUIDE.md) is the one-page guide for her.

---

## 1. Web app

```sh
cd web
npm ci
npm run dev        # http://localhost:5173 (simulated clip is used when Web Bluetooth is missing)
npm test           # unit tests (container, chunking, CRC, protocol, editors)
npm run build      # type-check + production build into web/dist
```

**Deploy:** push to `main`. Before the first deploy, set the repo's **Settings → Pages → Source** to **GitHub Actions**. The workflow in `.github/workflows/pages.yml` tests, builds and publishes the app to **https://joocpooc.github.io/hairclip/**. Web Bluetooth needs HTTPS, which Pages provides.

**Simulated clip:** In Settings, turn on "Simulated clip" to try everything without hardware. It is the default when the browser has no Web Bluetooth.

**Her phone (Android):** Open the Pages URL in **Chrome**, then use ⋮ → **Add to Home screen**. On iPhone, use the **Bluefy** browser instead; the app explains this itself.

---

## 2. Firmware: build and flash

### One-time setup (Windows)
1. Install Python 3 (the `py` launcher).
2. Install PlatformIO: `py -m pip install --user platformio`.
3. Run builds from **PowerShell or cmd**, not Git Bash. The ESP-IDF tool installer refuses MSYS shells.

### Build
```powershell
cd firmware
py -m platformio run -e hairclip
```
Every version is pinned in `platformio.ini`. The first build downloads about 1 GB of toolchain.

### Flash
1. Connect the board with a USB-C **data** cable. A new COM port appears (ESP32-S3 native USB).
2. Run:
   ```powershell
   py -m platformio run -e hairclip -t upload
   py -m platformio device monitor        # optional: serial console, 115200
   ```
3. If the upload can't connect:
   1. Hold **BOOT**.
   2. Tap **RESET** while still holding BOOT.
   3. Release BOOT and upload again. This forces download mode.
   4. Afterwards, press RESET to run the firmware.

   Light sleep (on battery only) can also hide the USB port. Press RESET first: light sleep is disabled for the first 30 s after boot.

You don't need to upload a filesystem image. The storage partition is formatted automatically on first boot.

### Native unit tests (C++ core on the PC)
They need a host g++ (e.g. WinLibs MinGW) on `PATH`:
```powershell
cd firmware
py -m platformio test -e native
```

### Serial test console (no phone needed)
In `py -m platformio device monitor`, type `help`. The commands are:
- `info`, `ls`
- `show <id>`, `next`, `rm <id>`
- `bright <5-80>`, `orient <0|1> <flip 0|1>`
- `ble`, `pair`, `sleep`, `erase yes`

To send a test animation without Bluetooth:
```powershell
node firmware/tools/make_sample.mjs sample.hcl          # 12-frame PNG animation with R/G/B corner markers
py firmware/tools/serial_put.py COM5 sample.hcl         # close the serial monitor first
```

---

## 3. What was tested, and what still needs the real board

**Tested here (no hardware):**
- Firmware **compiles and links** for the ESP32-S3. The app uses about 0.78 MB of the 3 MB app partition.
- **C++ core** (container validation, CRC32, upload receiver with ACK/NAK/duplicates): 9 native Unity tests on the shared vectors, all passing.
- **Web unit tests**: 64 passing, using the same shared vectors.
- **Web app end-to-end** in headless Edge against the simulated clip:
  - Photo, draw, pixel art, text (scroll and rainbow) and GIF editors.
  - Preview, pairing and upload.
  - Library ordering and favourites; playlist upload and rotation.
  - Settings round-trip.
  - Offline reload.

  None of these runs produced console errors.
- `make_sample.mjs` output was checked (valid container, 172×320 PNG frames).

**Not tested (needs the board and her phone):**
- Everything on real hardware: display, colours, buttons, storage, Bluetooth pairing and transfer, battery, sleep. The checklist below covers it in order.

### Unconfirmed settings (`firmware/include/config.h`)
| Setting | Default | Check |
|---|---|---|
| `LCD_SPI_HZ` | 40 MHz | Waveshare's demo uses 80 MHz. Raise it if the image is clean at 40 MHz. |
| `LCD_BGR` | `false` | If red and blue are swapped, set `true`. |
| `BAT_CORRECTION` | 0.992857 | Compare `info` battery mV with a multimeter on the battery. |
| `USB_POWER_MV` | 4250 | Reading above this counts as "on USB power". Check `info` on USB and on battery. |
| `POWER_LIGHT_SLEEP` | 1 | If the screen flickers or the button feels slow **on battery**, set it to 0. |
| `IMU_ADDR` | 0x6B | Not used by this firmware. |

LCD offsets (X 34, Y 0), colour inversion, pins and the battery divider are taken from Waveshare's schematic and demo code. They should be right, but the checklist verifies them too.

---

## 4. Hardware test checklist

Work through it in order. Open the serial monitor for steps 1–6.

**Display and storage (USB power)**
1. Flash, then press RESET. The **heart animation** plays, and the serial log shows `Hairclip 1.0.0 ready`. `info` shows about 12.9 MB total storage.
2. The image is centred, with no garbage columns or rows at the edges. If there are, the panel offsets in `config.h` are wrong.
3. Colours: run `make_sample.mjs` + `serial_put.py`. The top-left corner must be **red**, top-right **green** and bottom-left **blue**. If red and blue are swapped, set `LCD_BGR` to `true`.
4. The sample animates smoothly. Then `orient 1 0`, `orient 0 1` and `orient 1 1` should show landscape, flipped portrait and flipped landscape correctly. Finish with `orient 0 0`.
5. `bright 5` and `bright 80` change the backlight, with no flicker at any level.
6. Press RESET. The same item comes back. `rm <id>` brings back the heart.

**Button**

7. Short press: next item (needs 2+ items). Double press: "Bluetooth on" message.
8. Hold: after 5 s the screen counts down "Release: pair phone / Erase in N". Release before 15 s and it shows "Pairing mode". (Holding past 15 s erases everything; test that last.)

**Bluetooth (her Android phone, Chrome, the Pages URL)**

9. First connect (fresh clip): Android asks for a code, and the clip shows a **6-digit code**. Type it. The clip shows "Paired!" and the app connects.
10. Send a photo, a GIF, a drawing, pixel art and scrolling text. Each shows the progress bar, then appears on the clip and matches the preview.
11. Cancel a large GIF upload halfway. The clip keeps showing the previous item.
12. Disconnect, wait 4 min (Bluetooth turns off), and confirm the app can't find the clip. Double-press, and it connects again **without** a new code.
13. **Only her phone:** on a second phone, open the app and try to connect. It must be refused, and no code may appear on the clip. Then hold the clip 5 s and pair the second phone. The first phone is now forgotten and must re-pair. Afterwards, re-pair her phone (hold 5 s) and "Forget" Hairclip in the second phone's Bluetooth settings.
14. Settings in the app: brightness, landscape, flip and sleep timer all apply, and survive a RESET.

**Battery**

15. Connect the battery and unplug USB. `info` (re-plug USB to read) and the app's clip screen show a plausible battery level. Calibrate `BAT_CORRECTION` with a multimeter if needed.
16. On battery, with Bluetooth off: the animation is smooth, the button responds immediately and the screen doesn't flicker. If not, set `POWER_LIGHT_SLEEP` to 0.
17. "Turn screen off now" in the app (or the sleep timer) puts the clip to sleep. The screen and backlight go fully dark. Pressing the button wakes it with the last item.
18. Finally: hold 15 s and the screen counts down, then erases. The clip restarts with the heart and is ready to pair as new. Forget Hairclip on the phone and pair again.

---

## 5. Notes
- Wi-Fi is never started. Bluetooth is off except for 3 min after boot, after a double press, or while connected.
- Default brightness is 40%, capped at 80% (`MAX_BRIGHTNESS`). Low-battery shutdown is off (`LOW_BATTERY_SHUTDOWN 0`). Enable it once the battery readings are calibrated.
- Security summary: LE Secure Connections with bonding and MITM protection; a random passkey shown only on the clip; every characteristic and notification needs an authenticated, encrypted link. New phones can pair only during first setup or a 5 s hold, and a new pairing forgets the previous phone. See PLAN.md §6.

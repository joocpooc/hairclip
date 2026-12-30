# Hairclip protocol, version 1

All integers are **little-endian**. The reference implementations are `web/src/core/` (TypeScript) and `firmware/src/` (C++). Both are tested against `shared/test-vectors/vectors.json`, which `shared/gen-vectors.mjs` generates.

## 1. Content container (`.hcl`)

```
offset size field
0      4    magic "HCL1"
4      1    version = 1
5      1    kind: 0 still, 1 animation, 2 scroll
6      1    codec: 1 JPEG (baseline), 2 PNG
7      1    flags: bit0 loop, bit1 rotate (other bits 0; unknown bits are ignored)
8      2    width
10     2    height
12     2    frame_count
14     2    scroll_speed, px/s (scroll only, else 0)
16     2    background colour, RGB565 (letterbox fill)
18     10   reserved, 0
28     4    CRC32 of bytes 0..27
32     12×n frame table: offset u32, size u32, duration_ms u16, reserved u16
...         frame data (each frame a complete JPEG or PNG file)
```

**Validation.** The device does all of these checks and rejects the file on the first one that fails. The error numbers match `ContainerError`.

| # | Rule |
|---|---|
| 1 TooShort | file < 32 bytes, or the frame table runs past EOF |
| 2 TooLarge | file > 2 MiB |
| 3 BadMagic / 4 BadVersion / 5 BadHeaderCrc | as named |
| 6 BadKind / 7 BadCodec | unknown value |
| 8 BadDimensions | still/anim: exactly 172×320 or 320×172. Scroll: height 172 or 320, width ≥ the screen width for that height, width×height ≤ 1,409,024 px |
| 9 BadFrameCount | still and scroll: 1. Animation: 2…300 |
| 10 BadDuration | each frame 20…60000 ms |
| 11 BadFrameBounds | offset ≥ end of table, size ≥ 8, `size ≤ len − offset`. The check is written so it can't overflow |
| 12 BadFrameSignature | JPEG frames start `FF D8 FF`, PNG frames start with the 8-byte PNG signature |
| 13 BadScrollSpeed | scroll: 1…1000 px/s |

The decoder also checks that each decoded frame's size matches the header before drawing it. If an item's orientation doesn't match the screen, it's scaled down to fit and letterboxed with the background colour, unless its **rotate** flag is set: then it's turned 90° clockwise to fill the screen. The app sets rotate for sideways text. An item's orientation is wide if width > height; for a scroll strip, if its height is 172. A scroll strip moves right-to-left and wraps seamlessly; the app adds a gap at the end.

## 2. BLE GATT

Service `6a1c0001-5e1f-4c1b-9d4a-8f7d2c3b0001`

| Characteristic | UUID | Properties |
|---|---|---|
| Control | `6a1c0002-…0001` | write (with response), ≤ 512 bytes (long write allowed) |
| Data | `6a1c0003-…0001` | write without response |
| Status | `6a1c0004-…0001` | notify, read |

**Security.** Every characteristic, and the Status CCCD, requires an encrypted **and** authenticated (MITM) link. Pairing uses LE Secure Connections with bonding, and the device's IO capability is DisplayOnly (passkey). See PLAN.md §6 for the rules on when pairing is allowed.

The advertisement carries the 128-bit service UUID. The device name "Hairclip" goes in the scan response.

## 3. Messages

Control write: `[op u8][req_id u8][payload]`. Every request gets exactly one Status reply with the same `req_id` (1…255). `req_id` 0 is reserved for unsolicited events.

Status: `[type u8][req_id u8][payload]`. If a reply is longer than ATT_MTU − 3, the device notifies `[0xFE MORE][req_id]` instead. The app then reads the Status characteristic, which holds the full message.

| Op | Name | Payload | Reply |
|---|---|---|---|
| 0x01 | HELLO | – | INFO |
| 0x10 | BEGIN_UPLOAD | item_id u32, size u32, crc32 u32 | UPLOAD_READY |
| 0x11 | END_UPLOAD | – | OK or ERROR (after verifying) |
| 0x12 | CANCEL | – | OK |
| 0x20 | LIST | start u16 | LIST |
| 0x21 | DELETE | item_id u32 | OK / ERROR NotFound |
| 0x22 | SHOW | item_id u32 | OK, then a SHOWING event |
| 0x23 | SET_PLAYLIST | duration_s u16 (0 = no auto-advance), shuffle u8, count u8 (≤ 100), ids u32×count | OK |
| 0x30 | GET_SETTINGS | – | SETTINGS |
| 0x31 | SET_SETTINGS | brightness u8 (%), landscape u8, flip u8, sleep_min u16 (0 = never, ≤ 720) | SETTINGS (the values actually applied, e.g. brightness clamped to 5…max) |
| 0x32 | SLEEP | – | OK, then the clip goes to deep sleep and the link drops |

| Type | Name | Payload |
|---|---|---|
| 0x80 | OK | – |
| 0x81 | ERROR | code u8, detail u8 (container error for BadContainer) |
| 0x82 | INFO | proto u8, fw major/minor/patch u8×3, mtu u16, pairing_open u8, storage_total u32, storage_free u32, battery_mv u16 (0 = unknown), item_count u16, current_id u32 |
| 0x83 | UPLOAD_READY | max_payload u16, window u8, ack_every u8 |
| 0x84 | LIST | total u16, start u16, count u8, then {id u32, size u32}×count (≤ 60 a page) |
| 0x85 | SETTINGS | as SET_SETTINGS |
| 0x86 | SHOWING (event, req 0) | item_id u32 (0 = default animation) |
| 0x90 | ACK (req 0) | next expected seq u16 |
| 0x91 | NAK (req 0) | expected seq u16 |
| 0xFE | MORE | – (read the characteristic) |

Error codes: 1 BadRequest, 2 Busy, 3 NoSpace, 4 TooLarge, 5 BadCrc, 6 BadContainer, 7 NotFound, 8 Timeout, 9 NoUpload, 10 Io, 11 Unsupported.

Item ids are random non-zero u32 values chosen by the app, never `0xFFFFFFFF`. Uploading an existing id replaces that item.

## 4. Upload

1. The app sends `BEGIN_UPLOAD{id, size, crc}`. The device checks `32 ≤ size ≤ 2 MiB` and that there's enough free space, counting the space the item it replaces will release. It opens `/tmp/up.part` and replies `UPLOAD_READY{max_payload = min(MTU−5, 510), window = 8, ack_every = 4}`. A new BEGIN cancels any upload already in progress.
2. The app sends Data writes `[seq u16][payload]`. Chunk *i* carries bytes `[i·max_payload, …)`. Every chunk except the last must be exactly `max_payload` long. `seq = i mod 65536`.
3. Device receiver rules (`UploadReceiver`):
   - `seq == expected`: append, `expected++`. ACK(`expected`) every `ack_every` chunks and after the last one.
   - seq ahead of expected (a gap): NAK(`expected`) once. Further out-of-order chunks are ignored until `expected` advances.
   - seq behind (a duplicate): ACK(`expected`) again, so a sender that missed an ACK can carry on.
   - A wrong length, a chunk past the declared size, or an empty chunk aborts with ERROR BadRequest (req 0).
4. Sender rules (`sendChunks`): keep at most `window` unacknowledged chunks in flight. On ACK, advance. On NAK, go back to the requested chunk. If no ACK arrives for 3 s, go back to the last acknowledged chunk. After 3 timeouts in a row, give up.
5. The app sends `END_UPLOAD`. The device flushes and closes the temp file, **re-reads it from flash**, then checks the size and CRC32 and validates the container. Only then does it `rename()` the file over `/items/<id>.hcl`. LittleFS rename is atomic. The device replies OK, makes the item current and sends SHOWING.
6. If there's no data for 15 s, the device sends ERROR Timeout (req 0). On CANCEL, a disconnect or any error, the temp file is deleted. At boot, everything in `/tmp` is deleted.

A dropped link at any point leaves the previously saved content untouched.

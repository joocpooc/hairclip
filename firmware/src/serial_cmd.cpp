#include "serial_cmd.h"
#include <Arduino.h>
#include <esp_heap_caps.h>
#include "app.h"
#include "battery.h"
#include "ble.h"
#include "config.h"
#include "hcl_core.h"
#include "player.h"
#include "power.h"
#include "settings.h"
#include "storage.h"

namespace {
char line_[96];
size_t len_ = 0;

uint32_t hex32(const char* s) { return (uint32_t)strtoul(s, nullptr, 16); }

void info() {
  Serial.printf("Hairclip fw %d.%d.%d\n", FW_VERSION_MAJOR, FW_VERSION_MINOR, FW_VERSION_PATCH);
  Serial.printf("storage: %lu free of %lu bytes, %u items\n", (unsigned long)storage::freeBytes(), (unsigned long)storage::totalBytes(), (unsigned)storage::count());
  Serial.printf("showing: %08lx\n", (unsigned long)player::current());
  const DeviceSettings& s = settings::get();
  Serial.printf("settings: brightness %u%% landscape %d flip %d sleep %u min\n", s.brightness, s.landscape, s.flip, s.sleepMin);
  Serial.printf("battery: %u mV (uncalibrated)\n", battery::readMv());
  Serial.printf("ble: %s, pairing %s, ready %d, mtu %u\n", ble::isOn() ? "on" : "off", ble::pairingOpen() ? "open" : "closed", ble::isReady(), ble::mtu());
  Serial.printf("heap: %u internal, %u psram free\n", (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL), (unsigned)heap_caps_get_free_size(MALLOC_CAP_SPIRAM));
}

void ls() {
  static uint32_t ids[storage::MAX_ITEMS], sizes[storage::MAX_ITEMS];
  const size_t n = storage::list(ids, sizes, storage::MAX_ITEMS);
  for (size_t i = 0; i < n; i++) Serial.printf("%08lx %7lu%s\n", (unsigned long)ids[i], (unsigned long)sizes[i], ids[i] == player::current() ? "  <- showing" : "");
  Serial.printf("%u items\n", (unsigned)n);
}

/** put <id hex> <size> <crc32 hex>, then exactly <size> raw bytes in blocks of PUT_BLOCK.
 *  The clip prints "+" after each full block; the sender waits for it (USB CDC drops bytes on overflow). */
constexpr uint32_t PUT_BLOCK = 4096;
void put(uint32_t id, uint32_t size, uint32_t crc) {
  if (id == 0 || id == 0xFFFFFFFFu || size < hcl::HEADER_SIZE || size > hcl::MAX_FILE_BYTES) { Serial.println("ERR bad args"); return; }
  if (!storage::uploadBegin(size)) { Serial.println("ERR open"); return; }
  Serial.println("READY");
  static uint8_t buf[1024];
  uint32_t got = 0, last = millis();
  while (got < size) {
    const int avail = Serial.available();
    if (avail > 0) {
      const size_t n = Serial.readBytes(buf, min<size_t>(min<size_t>((size_t)avail, sizeof buf), size - got));
      if (!storage::uploadAppend(buf, n)) { storage::uploadAbort(); Serial.println("ERR write"); return; }
      const uint32_t before = got / PUT_BLOCK;
      got += n;
      last = millis();
      if (got / PUT_BLOCK != before && got < size) Serial.write('+');
    } else if (millis() - last > 10000) {
      storage::uploadAbort();
      Serial.printf("ERR timeout after %lu bytes\n", (unsigned long)got);
      return;
    } else delay(1);
  }
  player::release();
  uint8_t detail = 0;
  const uint8_t r = storage::uploadCommit(id, size, crc, &detail);
  if (r) {
    Serial.printf("ERR %u (%s)\n", r, r == hcl::err::BAD_CONTAINER ? hcl::containerErrorName(detail) : "");
    app::showItem(settings::currentId());
    return;
  }
  Serial.println("OK");
  app::showItem(id);
}

void run(char* cmd) {
  char* argv[5] = {};
  int argc = 0;
  for (char* t = strtok(cmd, " "); t && argc < 5; t = strtok(nullptr, " ")) argv[argc++] = t;
  if (!argc) return;
  const char* c = argv[0];
  app::noteActivity();
  if (!strcmp(c, "help")) {
    Serial.println("info | ls | show <id> | next | rm <id> | bright <5-80> | orient <0|1> <flip 0|1>\n"
                   "put <id> <size> <crc32> (then raw bytes) | ble | pair | sleep | erase yes");
  } else if (!strcmp(c, "info")) info();
  else if (!strcmp(c, "ls")) ls();
  else if (!strcmp(c, "show") && argc == 2) { if (storage::exists(hex32(argv[1]))) { app::showItem(hex32(argv[1])); Serial.println("OK"); } else Serial.println("ERR not found"); }
  else if (!strcmp(c, "next")) { app::next(); Serial.printf("OK %08lx\n", (unsigned long)player::current()); }
  else if (!strcmp(c, "rm") && argc == 2) {
    const uint32_t id = hex32(argv[1]);
    if (!storage::remove(id)) { Serial.println("ERR not found"); return; }
    if (player::current() == id) app::next();
    if (player::current() == id) app::showItem(0);
    Serial.println("OK");
  } else if (!strcmp(c, "bright") && argc == 2) {
    settings::get().brightness = (uint8_t)constrain(atoi(argv[1]), MIN_BRIGHTNESS, MAX_BRIGHTNESS);
    settings::save(); app::applySettings(); Serial.println("OK");
  } else if (!strcmp(c, "orient") && argc == 3) {
    settings::get().landscape = atoi(argv[1]) == 1;
    settings::get().flip = atoi(argv[2]) == 1;
    settings::save(); app::applySettings(); Serial.println("OK");
  } else if (!strcmp(c, "put") && argc == 4) put(hex32(argv[1]), (uint32_t)strtoul(argv[2], nullptr, 10), hex32(argv[3]));
  else if (!strcmp(c, "ble")) { ble::enable(BLE_WINDOW_MS); Serial.println("OK bluetooth on for 3 min"); }
  else if (!strcmp(c, "pair")) { ble::openPairing(); Serial.println("OK pairing open for 3 min"); }
  else if (!strcmp(c, "sleep")) { Serial.println("OK sleeping; press BOOT to wake"); Serial.flush(); power::requestDeepSleep(200); }
  else if (!strcmp(c, "erase") && argc == 2 && !strcmp(argv[1], "yes")) { Serial.println("OK erasing"); Serial.flush(); app::factoryReset(); }
  else Serial.println("ERR unknown command (try help)");
}
}  // namespace

namespace serialcmd {
void begin() { Serial.setTimeout(50); }

void poll() {
  while (Serial.available()) {
    const int ch = Serial.read();
    if (ch == '\r') continue;
    if (ch == '\n') { line_[len_] = 0; run(line_); len_ = 0; return; }
    if (len_ < sizeof line_ - 1) line_[len_++] = (char)ch;
  }
}
}  // namespace serialcmd

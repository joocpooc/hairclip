#include "settings.h"
#include <Preferences.h>
#include "config.h"

namespace {
Preferences prefs_;
DeviceSettings s_{DEFAULT_BRIGHTNESS, false, false, 0};
Playlist pl_{};
uint32_t current_ = 0;
constexpr size_t MAX_ORDER = 256;
}  // namespace

namespace settings {

void begin() {
  prefs_.begin("hairclip", false);
  s_.brightness = prefs_.getUChar("bright", DEFAULT_BRIGHTNESS);
  if (s_.brightness > MAX_BRIGHTNESS || s_.brightness < MIN_BRIGHTNESS) s_.brightness = DEFAULT_BRIGHTNESS;
  s_.landscape = prefs_.getBool("land", false);
  s_.flip = prefs_.getBool("flip", false);
  s_.sleepMin = prefs_.getUShort("sleep", 0);
  if (s_.sleepMin > 720) s_.sleepMin = 0;
  current_ = prefs_.getULong("cur", 0);
  pl_.durationS = prefs_.getUShort("pldur", 0);
  pl_.shuffle = prefs_.getBool("plshuf", false);
  const size_t n = prefs_.isKey("plids") ? prefs_.getBytes("plids", pl_.ids, sizeof pl_.ids) : 0;
  pl_.count = (uint8_t)(n / 4);
}

DeviceSettings& get() { return s_; }

void save() {
  prefs_.putUChar("bright", s_.brightness);
  prefs_.putBool("land", s_.landscape);
  prefs_.putBool("flip", s_.flip);
  prefs_.putUShort("sleep", s_.sleepMin);
}

uint32_t currentId() { return current_; }
void setCurrentId(uint32_t id) {
  if (id == current_) return;
  current_ = id;
  prefs_.putULong("cur", id);
}

Playlist& playlist() { return pl_; }
void savePlaylist() {
  prefs_.putUShort("pldur", pl_.durationS);
  prefs_.putBool("plshuf", pl_.shuffle);
  if (pl_.count) prefs_.putBytes("plids", pl_.ids, pl_.count * 4u);
  else prefs_.remove("plids");
}

size_t order(uint32_t* out, size_t max) {
  const size_t n = prefs_.isKey("order") ? prefs_.getBytes("order", out, max * 4) / 4 : 0;
  return n;
}
void setOrder(const uint32_t* ids, size_t n) {
  if (n > MAX_ORDER) n = MAX_ORDER;
  if (n) prefs_.putBytes("order", ids, n * 4);
  else prefs_.remove("order");
}

void eraseAll() {
  prefs_.clear();
  s_ = DeviceSettings{DEFAULT_BRIGHTNESS, false, false, 0};
  pl_ = Playlist{};
  current_ = 0;
}

}  // namespace settings

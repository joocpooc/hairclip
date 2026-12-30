// Persistent settings and state in NVS.
#pragma once
#include <stdint.h>
#include <stddef.h>
#include "hcl_limits.h"

struct DeviceSettings {
  uint8_t brightness;
  bool landscape;
  bool flip;
  uint16_t sleepMin;
};

struct Playlist {
  uint32_t ids[hcl::MAX_PLAYLIST];
  uint8_t count;
  uint16_t durationS;
  bool shuffle;
};

namespace settings {
void begin();
DeviceSettings& get();
void save();

uint32_t currentId();
void setCurrentId(uint32_t id);

Playlist& playlist();
void savePlaylist();

/** Item display order (ids), newest last. */
size_t order(uint32_t* out, size_t max);
void setOrder(const uint32_t* ids, size_t n);

void eraseAll();
}  // namespace settings

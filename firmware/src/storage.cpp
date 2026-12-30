#include "storage.h"
#include <Arduino.h>
#include <LittleFS.h>
#include <esp_heap_caps.h>
#include "hcl_core.h"
#include "settings.h"

namespace {
constexpr const char* TMP_PATH = "/tmp/up.part";
File up_;
uint32_t upWritten_ = 0;

String pathFor(uint32_t id) {
  char b[24];
  snprintf(b, sizeof b, "/items/%08lx.hcl", (unsigned long)id);
  return String(b);
}

bool parseName(const char* name, uint32_t* id) {
  // "xxxxxxxx.hcl"
  if (strlen(name) != 12 || strcmp(name + 8, ".hcl") != 0) return false;
  char* end = nullptr;
  const unsigned long v = strtoul(name, &end, 16);
  if (end != name + 8 || v == 0 || v == 0xFFFFFFFFul) return false;
  *id = (uint32_t)v;
  return true;
}

/** Order from NVS, filtered to files that exist, plus any files missing from it. */
size_t ordered(uint32_t* ids, size_t max) {
  static uint32_t files[storage::MAX_ITEMS];
  size_t nf = 0;
  File dir = LittleFS.open("/items");
  if (dir && dir.isDirectory()) {
    for (File f = dir.openNextFile(); f && nf < storage::MAX_ITEMS; f = dir.openNextFile()) {
      uint32_t id;
      if (!f.isDirectory() && parseName(f.name(), &id)) files[nf++] = id;
    }
  }
  static uint32_t ord[storage::MAX_ITEMS];
  const size_t no = settings::order(ord, storage::MAX_ITEMS);
  size_t n = 0;
  for (size_t i = 0; i < no && n < max; i++)
    for (size_t k = 0; k < nf; k++)
      if (files[k] == ord[i]) { ids[n++] = ord[i]; files[k] = 0; break; }
  for (size_t k = 0; k < nf && n < max; k++)
    if (files[k]) ids[n++] = files[k];
  return n;
}

void appendOrder(uint32_t id) {
  static uint32_t ord[storage::MAX_ITEMS];
  size_t n = settings::order(ord, storage::MAX_ITEMS);
  for (size_t i = 0; i < n; i++) if (ord[i] == id) return;
  if (n == storage::MAX_ITEMS) return;
  ord[n++] = id;
  settings::setOrder(ord, n);
}
void dropOrder(uint32_t id) {
  static uint32_t ord[storage::MAX_ITEMS];
  size_t n = settings::order(ord, storage::MAX_ITEMS), w = 0;
  for (size_t i = 0; i < n; i++) if (ord[i] != id) ord[w++] = ord[i];
  settings::setOrder(ord, w);
}
}  // namespace

namespace storage {

bool begin() {
  // Partition label "spiffs" (partitions.csv); format only if it can't be mounted.
  if (!LittleFS.begin(true, "/littlefs", 10, "spiffs")) return false;
  if (!LittleFS.exists("/items")) LittleFS.mkdir("/items");
  if (!LittleFS.exists("/tmp")) LittleFS.mkdir("/tmp");
  // Leftovers from an interrupted upload are never used.
  File dir = LittleFS.open("/tmp");
  for (File f = dir.openNextFile(); f; f = dir.openNextFile()) {
    String p = String("/tmp/") + f.name();
    f.close();
    LittleFS.remove(p);
  }
  return true;
}

uint32_t totalBytes() { return (uint32_t)LittleFS.totalBytes(); }
uint32_t freeBytes() {
  const size_t t = LittleFS.totalBytes(), u = LittleFS.usedBytes();
  return u >= t ? 0 : (uint32_t)(t - u);
}

size_t list(uint32_t* ids, uint32_t* sizes, size_t max) {
  const size_t n = ordered(ids, max);
  if (sizes) for (size_t i = 0; i < n; i++) sizes[i] = sizeOf(ids[i]);
  return n;
}
size_t count() {
  static uint32_t ids[MAX_ITEMS];
  return ordered(ids, MAX_ITEMS);
}
bool exists(uint32_t id) { return id && LittleFS.exists(pathFor(id)); }
uint32_t sizeOf(uint32_t id) {
  File f = LittleFS.open(pathFor(id), "r");
  return f ? (uint32_t)f.size() : 0;
}

uint8_t* load(uint32_t id, size_t* len) {
  File f = LittleFS.open(pathFor(id), "r");
  if (!f) return nullptr;
  const size_t n = f.size();
  if (n < hcl::HEADER_SIZE || n > hcl::MAX_FILE_BYTES) return nullptr;
  uint8_t* buf = (uint8_t*)heap_caps_malloc(n, MALLOC_CAP_SPIRAM);
  if (!buf) return nullptr;
  if (f.read(buf, n) != n) { free(buf); return nullptr; }
  *len = n;
  return buf;
}

bool remove(uint32_t id) {
  if (!exists(id)) return false;
  dropOrder(id);
  return LittleFS.remove(pathFor(id));
}

bool uploadBegin(uint32_t expectedSize) {
  uploadAbort();
  if (expectedSize > hcl::MAX_FILE_BYTES) return false;
  up_ = LittleFS.open(TMP_PATH, "w");
  upWritten_ = 0;
  return (bool)up_;
}

bool uploadAppend(const uint8_t* data, size_t len) {
  if (!up_) return false;
  if (up_.write(data, len) != len) return false;
  upWritten_ += len;
  return true;
}

void uploadAbort() {
  if (up_) up_.close();
  if (LittleFS.exists(TMP_PATH)) LittleFS.remove(TMP_PATH);
  upWritten_ = 0;
}

uint8_t verifyItem(const uint8_t* buf, size_t len, uint8_t* detail) {
  hcl::Header h;
  const hcl::ContainerError ce = hcl::validateContainer(buf, len, &h);
  if (ce != hcl::CE_OK) { *detail = ce; return hcl::err::BAD_CONTAINER; }
  // The declared size must match each frame's real image size.
  for (uint16_t i = 0; i < h.frameCount; i++) {
    const hcl::Frame fr = hcl::frameAt(buf, i);
    uint16_t w, ht;
    if (!hcl::imageDims(buf + fr.offset, fr.size, h.codec, &w, &ht) || w != h.width || ht != h.height) {
      *detail = hcl::CE_BAD_DIMENSIONS;
      return hcl::err::BAD_CONTAINER;
    }
  }
  return 0;
}

uint8_t uploadCommit(uint32_t id, uint32_t size, uint32_t crc, uint8_t* detail) {
  *detail = 0;
  if (!up_) return hcl::err::NO_UPLOAD;
  up_.flush();
  up_.close();
  if (upWritten_ != size) { uploadAbort(); return hcl::err::NO_UPLOAD; }

  // Re-read from flash so we verify what was actually stored, not what we meant to store.
  File f = LittleFS.open(TMP_PATH, "r");
  if (!f || f.size() != size) { uploadAbort(); return hcl::err::IO; }
  uint8_t* buf = (uint8_t*)heap_caps_malloc(size, MALLOC_CAP_SPIRAM);
  if (!buf) { f.close(); uploadAbort(); return hcl::err::NO_SPACE; }
  const bool readOk = f.read(buf, size) == size;
  f.close();
  uint8_t result = 0;
  if (!readOk) result = hcl::err::IO;
  else if (hcl::crc32(buf, size) != crc) result = hcl::err::BAD_CRC;
  else result = verifyItem(buf, size, detail);
  free(buf);
  if (result) { uploadAbort(); return result; }

  // littlefs rename replaces an existing file atomically.
  const String dst = pathFor(id);
  if (!LittleFS.rename(TMP_PATH, dst)) {
    // Fallback if the VFS layer refuses to overwrite: the new file is already verified.
    LittleFS.remove(dst);
    if (!LittleFS.rename(TMP_PATH, dst)) { uploadAbort(); return hcl::err::IO; }
  }
  appendOrder(id);
  return 0;
}

void eraseAll() {
  uploadAbort();
  LittleFS.format();
  LittleFS.mkdir("/items");
  LittleFS.mkdir("/tmp");
}

}  // namespace storage

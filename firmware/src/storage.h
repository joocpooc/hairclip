// Item files on LittleFS. Uploads go to a temp file that is verified, then renamed into
// place, so a dropped connection or power cut never leaves a half-written item.
#pragma once
#include <stddef.h>
#include <stdint.h>

namespace storage {
constexpr size_t MAX_ITEMS = 256;

bool begin();
uint32_t totalBytes();
uint32_t freeBytes();

/** Items in display order. Returns how many were written to ids/sizes. */
size_t list(uint32_t* ids, uint32_t* sizes, size_t max);
size_t count();
bool exists(uint32_t id);
uint32_t sizeOf(uint32_t id);
/** Reads a whole item into PSRAM. Caller frees with free(). Null on error. */
uint8_t* load(uint32_t id, size_t* len);
bool remove(uint32_t id);

// Upload (single writer).
bool uploadBegin(uint32_t expectedSize);
bool uploadAppend(const uint8_t* data, size_t len);
void uploadAbort();
/**
 * Closes the temp file, re-reads it, checks size, CRC and container (including each
 * frame's real image size), then atomically replaces /items/<id>.hcl.
 * Returns 0 or an hcl::err code; `detail` receives the container error, if any.
 */
uint8_t uploadCommit(uint32_t id, uint32_t size, uint32_t crc, uint8_t* detail);

/** Validates a buffer like uploadCommit does (used by the serial `put` command too). */
uint8_t verifyItem(const uint8_t* buf, size_t len, uint8_t* detail);

void eraseAll();
}  // namespace storage

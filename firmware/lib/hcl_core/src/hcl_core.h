// Pure, hardware-independent core: CRC32, container validation, upload receiver,
// image header sniffing. Compiled for the ESP32 and for the native unit tests.
// Mirrors web/src/core/{crc32,container,protocol}.ts; both are checked against
// shared/test-vectors/vectors.json.
#pragma once
#include <stddef.h>
#include <stdint.h>
#include "hcl_limits.h"

namespace hcl {

// ---------- CRC-32/ISO-HDLC (zlib) ----------
uint32_t crc32(const uint8_t* data, size_t len, uint32_t crc = 0);

// ---------- container ----------
enum ContainerError : uint8_t {
  CE_OK = 0, CE_TOO_SHORT, CE_TOO_LARGE, CE_BAD_MAGIC, CE_BAD_VERSION, CE_BAD_HEADER_CRC,
  CE_BAD_KIND, CE_BAD_CODEC, CE_BAD_DIMENSIONS, CE_BAD_FRAME_COUNT, CE_BAD_DURATION,
  CE_BAD_FRAME_BOUNDS, CE_BAD_FRAME_SIGNATURE, CE_BAD_SCROLL_SPEED,
};
const char* containerErrorName(uint8_t e);

struct Header {
  uint8_t kind, codec;
  bool loop;
  bool rotate;  // flags bit1: turn 90° to fill a screen of the other orientation
  uint16_t width, height, frameCount, scrollSpeed, bg565;
};
struct Frame {
  uint32_t offset, size;
  uint16_t durationMs;
};

inline uint16_t rd16(const uint8_t* p) { return (uint16_t)(p[0] | (p[1] << 8)); }
inline uint32_t rd32(const uint8_t* p) { return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24); }
inline void wr16(uint8_t* p, uint16_t v) { p[0] = v & 255; p[1] = v >> 8; }
inline void wr32(uint8_t* p, uint32_t v) { p[0] = v & 255; p[1] = (v >> 8) & 255; p[2] = (v >> 16) & 255; p[3] = v >> 24; }

/** Validates a whole container in memory. On success fills `out` (may be null). */
ContainerError validateContainer(const uint8_t* buf, size_t len, Header* out);
/** Reads frame `i` of an already-validated container. */
Frame frameAt(const uint8_t* buf, uint16_t i);

// ---------- image header sniffing ----------
/**
 * Reads width/height from a JPEG (baseline SOF0/SOF1 only, since the decoder can't do
 * progressive) or PNG header. Returns false if the header is missing, truncated or unsupported.
 */
bool imageDims(const uint8_t* data, size_t len, uint8_t codec, uint16_t* w, uint16_t* h);

// ---------- upload receiver ----------
enum RxKind : uint8_t { RX_APPEND, RX_REPLY, RX_IGNORE, RX_ERROR };
struct RxResult {
  RxKind kind;
  const uint8_t* payload;  // RX_APPEND: points into the chunk
  size_t payloadLen;
  bool hasReply;
  uint8_t reply[4];        // ACK or NAK status message
  uint8_t errorCode;       // RX_ERROR
};

class UploadReceiver {
 public:
  void begin(uint32_t size, uint16_t maxPayload, uint8_t ackEvery);
  RxResult onChunk(const uint8_t* chunk, size_t len);
  bool complete() const { return received_ == size_; }
  uint32_t received() const { return received_; }
  uint32_t size() const { return size_; }

 private:
  uint32_t size_ = 0, received_ = 0, expected_ = 0;
  uint16_t maxPayload_ = 0;
  uint8_t ackEvery_ = 4;
  bool nakSent_ = false;
};

// ---------- protocol constants ----------
namespace op {
constexpr uint8_t HELLO = 0x01, BEGIN_UPLOAD = 0x10, END_UPLOAD = 0x11, CANCEL = 0x12, LIST = 0x20, DELETE_ = 0x21,
                  SHOW = 0x22, SET_PLAYLIST = 0x23, GET_SETTINGS = 0x30, SET_SETTINGS = 0x31, SLEEP = 0x32;
}
namespace st {
constexpr uint8_t OK = 0x80, ERROR = 0x81, INFO = 0x82, UPLOAD_READY = 0x83, LIST = 0x84, SETTINGS = 0x85, SHOWING = 0x86,
                  ACK = 0x90, NAK = 0x91, MORE = 0xFE;
}
namespace err {
constexpr uint8_t BAD_REQUEST = 1, BUSY = 2, NO_SPACE = 3, TOO_LARGE = 4, BAD_CRC = 5, BAD_CONTAINER = 6, NOT_FOUND = 7,
                  TIMEOUT = 8, NO_UPLOAD = 9, IO = 10, UNSUPPORTED = 11;
}

}  // namespace hcl

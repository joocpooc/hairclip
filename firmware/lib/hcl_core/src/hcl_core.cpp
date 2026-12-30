#include "hcl_core.h"

namespace hcl {

// ---------- CRC32 ----------
static uint32_t crcTable[256];
static bool crcInit = false;

uint32_t crc32(const uint8_t* data, size_t len, uint32_t crc) {
  if (!crcInit) {
    for (uint32_t n = 0; n < 256; n++) {
      uint32_t c = n;
      for (int k = 0; k < 8; k++) c = (c & 1) ? 0xEDB88320u ^ (c >> 1) : c >> 1;
      crcTable[n] = c;
    }
    crcInit = true;
  }
  uint32_t c = ~crc;
  for (size_t i = 0; i < len; i++) c = crcTable[(c ^ data[i]) & 0xFF] ^ (c >> 8);
  return ~c;
}

// ---------- container ----------
const char* containerErrorName(uint8_t e) {
  static const char* const names[] = {"Ok", "TooShort", "TooLarge", "BadMagic", "BadVersion", "BadHeaderCrc", "BadKind",
                                      "BadCodec", "BadDimensions", "BadFrameCount", "BadDuration", "BadFrameBounds",
                                      "BadFrameSignature", "BadScrollSpeed"};
  return e < sizeof(names) / sizeof(names[0]) ? names[e] : "Unknown";
}

static const uint8_t JPEG_SIG[] = {0xFF, 0xD8, 0xFF};
static const uint8_t PNG_SIG[] = {0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A};

ContainerError validateContainer(const uint8_t* buf, size_t len, Header* out) {
  if (len < HEADER_SIZE) return CE_TOO_SHORT;
  if (len > MAX_FILE_BYTES) return CE_TOO_LARGE;
  if (buf[0] != 'H' || buf[1] != 'C' || buf[2] != 'L' || buf[3] != '1') return CE_BAD_MAGIC;
  if (buf[4] != CONTAINER_VERSION) return CE_BAD_VERSION;
  if (rd32(buf + 28) != crc32(buf, 28)) return CE_BAD_HEADER_CRC;

  const uint8_t kind = buf[5], codec = buf[6];
  const uint16_t width = rd16(buf + 8), height = rd16(buf + 10), frameCount = rd16(buf + 12), scrollSpeed = rd16(buf + 14);
  if (kind > KIND_SCROLL) return CE_BAD_KIND;
  if (codec != CODEC_JPEG && codec != CODEC_PNG) return CE_BAD_CODEC;

  if (kind == KIND_SCROLL) {
    if (height != SCREEN_W && height != SCREEN_H) return CE_BAD_DIMENSIONS;
    const uint16_t minW = height == SCREEN_H ? SCREEN_W : SCREEN_H;
    if (width < minW || (uint32_t)width * (uint32_t)height > MAX_STRIP_PIXELS) return CE_BAD_DIMENSIONS;
    if (scrollSpeed < MIN_SCROLL_SPEED || scrollSpeed > MAX_SCROLL_SPEED) return CE_BAD_SCROLL_SPEED;
  } else {
    const bool portrait = width == SCREEN_W && height == SCREEN_H;
    const bool landscape = width == SCREEN_H && height == SCREEN_W;
    if (!portrait && !landscape) return CE_BAD_DIMENSIONS;
  }
  const bool fcOk = kind == KIND_ANIM ? (frameCount >= 2 && frameCount <= MAX_FRAMES) : frameCount == 1;
  if (!fcOk) return CE_BAD_FRAME_COUNT;

  // frameCount ≤ 300, so this cannot overflow.
  const uint32_t tableEnd = HEADER_SIZE + (uint32_t)frameCount * FRAME_ENTRY_SIZE;
  if (tableEnd > len) return CE_TOO_SHORT;
  const uint8_t* sig = codec == CODEC_JPEG ? JPEG_SIG : PNG_SIG;
  const size_t sigLen = codec == CODEC_JPEG ? sizeof(JPEG_SIG) : sizeof(PNG_SIG);
  for (uint16_t i = 0; i < frameCount; i++) {
    const uint8_t* e = buf + HEADER_SIZE + (uint32_t)i * FRAME_ENTRY_SIZE;
    const uint32_t offset = rd32(e), size = rd32(e + 4);
    const uint16_t duration = rd16(e + 8);
    if (duration < MIN_FRAME_MS || duration > MAX_FRAME_MS) return CE_BAD_DURATION;
    // len ≤ 2 MiB, so `len - offset` is safe once offset ≤ len; no addition can overflow.
    if (offset < tableEnd || offset > len || size < MIN_FRAME_BYTES || size > len - offset) return CE_BAD_FRAME_BOUNDS;
    for (size_t k = 0; k < sigLen; k++)
      if (buf[offset + k] != sig[k]) return CE_BAD_FRAME_SIGNATURE;
  }
  if (out) {
    out->kind = kind;
    out->codec = codec;
    out->loop = (buf[7] & 1) != 0;
    out->rotate = (buf[7] & 2) != 0;
    out->width = width;
    out->height = height;
    out->frameCount = frameCount;
    out->scrollSpeed = scrollSpeed;
    out->bg565 = rd16(buf + 16);
  }
  return CE_OK;
}

Frame frameAt(const uint8_t* buf, uint16_t i) {
  const uint8_t* e = buf + HEADER_SIZE + (uint32_t)i * FRAME_ENTRY_SIZE;
  return Frame{rd32(e), rd32(e + 4), rd16(e + 8)};
}

// ---------- image dims ----------
bool imageDims(const uint8_t* d, size_t len, uint8_t codec, uint16_t* w, uint16_t* h) {
  if (codec == CODEC_PNG) {
    // Signature (8) + IHDR length (4) + "IHDR" (4) + width (4) + height (4)
    if (len < 24 || d[12] != 'I' || d[13] != 'H' || d[14] != 'D' || d[15] != 'R') return false;
    const uint32_t pw = ((uint32_t)d[16] << 24) | ((uint32_t)d[17] << 16) | ((uint32_t)d[18] << 8) | d[19];
    const uint32_t ph = ((uint32_t)d[20] << 24) | ((uint32_t)d[21] << 16) | ((uint32_t)d[22] << 8) | d[23];
    if (pw == 0 || ph == 0 || pw > 0xFFFF || ph > 0xFFFF) return false;
    *w = (uint16_t)pw;
    *h = (uint16_t)ph;
    return true;
  }
  if (codec != CODEC_JPEG || len < 4 || d[0] != 0xFF || d[1] != 0xD8) return false;
  size_t i = 2;
  while (i + 4 <= len) {
    if (d[i] != 0xFF) return false;
    const uint8_t m = d[i + 1];
    if (m == 0xFF) { i++; continue; }  // fill byte
    if (m == 0xD8 || (m >= 0xD0 && m <= 0xD7) || m == 0x01) { i += 2; continue; }
    const uint16_t segLen = (uint16_t)((d[i + 2] << 8) | d[i + 3]);
    if (segLen < 2) return false;
    if (m == 0xC0 || m == 0xC1) {  // baseline / extended sequential
      if (i + 9 > len) return false;
      *h = (uint16_t)((d[i + 5] << 8) | d[i + 6]);
      *w = (uint16_t)((d[i + 7] << 8) | d[i + 8]);
      return *w > 0 && *h > 0;
    }
    if ((m >= 0xC2 && m <= 0xCF) && m != 0xC4 && m != 0xC8 && m != 0xCC) return false;  // progressive / lossless / arithmetic
    if (m == 0xDA || m == 0xD9) return false;  // reached scan data without a frame header
    i += 2 + segLen;
  }
  return false;
}

// ---------- receiver ----------
void UploadReceiver::begin(uint32_t size, uint16_t maxPayload, uint8_t ackEvery) {
  size_ = size;
  maxPayload_ = maxPayload;
  ackEvery_ = ackEvery ? ackEvery : 1;
  received_ = 0;
  expected_ = 0;
  nakSent_ = false;
}

static void seqMsg(uint8_t* out, uint8_t type, uint16_t seq) {
  out[0] = type;
  out[1] = 0;
  out[2] = seq & 0xFF;
  out[3] = seq >> 8;
}

RxResult UploadReceiver::onChunk(const uint8_t* chunk, size_t len) {
  RxResult r{};
  if (len < 3) { r.kind = RX_ERROR; r.errorCode = err::BAD_REQUEST; return r; }
  const uint16_t seq = rd16(chunk);
  const uint16_t exp = (uint16_t)(expected_ & 0xFFFF);
  if (seq != exp) {
    const bool ahead = (uint16_t)(seq - exp) < 0x8000;
    if (ahead && !nakSent_) {
      nakSent_ = true;
      r.kind = RX_REPLY; r.hasReply = true; seqMsg(r.reply, st::NAK, exp);
      return r;
    }
    if (!ahead) {  // duplicate: the sender missed an ACK
      r.kind = RX_REPLY; r.hasReply = true; seqMsg(r.reply, st::ACK, exp);
      return r;
    }
    r.kind = RX_IGNORE;
    return r;
  }
  const size_t n = len - 2;
  const uint32_t remaining = size_ - received_;
  if (n > maxPayload_ || n > remaining || (n < maxPayload_ && n != remaining)) {
    r.kind = RX_ERROR; r.errorCode = err::BAD_REQUEST;
    return r;
  }
  received_ += (uint32_t)n;
  expected_++;
  nakSent_ = false;
  r.kind = RX_APPEND;
  r.payload = chunk + 2;
  r.payloadLen = n;
  if (expected_ % ackEvery_ == 0 || complete()) { r.hasReply = true; seqMsg(r.reply, st::ACK, (uint16_t)(expected_ & 0xFFFF)); }
  return r;
}

}  // namespace hcl

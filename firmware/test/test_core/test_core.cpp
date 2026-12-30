// Native unit tests: same shared vectors as web/src/core/core.test.ts.
// Run: pio test -e native
#include <unity.h>
#include <string.h>
#include <stdio.h>
#include "hcl_core.h"
#include "../vectors.h"

using namespace hcl;

void setUp() {}
void tearDown() {}

static void test_crc_vectors() {
  for (const auto& v : CRC_VECS) {
    char msg[64];
    snprintf(msg, sizeof msg, "crc %s", v.name);
    TEST_ASSERT_EQUAL_HEX32_MESSAGE(v.crc, crc32(v.data, v.len), msg);
  }
}

static void test_crc_incremental() {
  const auto& v = CRC_VECS[6];  // seq-1000
  TEST_ASSERT_EQUAL_HEX32(crc32(v.data, v.len), crc32(v.data + 300, v.len - 300, crc32(v.data, 300)));
}

static void test_container_vectors() {
  for (const auto& v : CONT_VECS) {
    Header hd;
    const ContainerError e = validateContainer(v.data, v.len, &hd);
    char msg[96];
    snprintf(msg, sizeof msg, "%s: got %s", v.name, containerErrorName(e));
    TEST_ASSERT_EQUAL_STRING_MESSAGE(v.expect, containerErrorName(e), msg);
  }
}

static void test_container_parsed_fields() {
  Header hd;
  TEST_ASSERT_EQUAL(CE_OK, validateContainer(CONT_VECS[1].data, CONT_VECS[1].len, &hd));  // anim landscape png
  TEST_ASSERT_EQUAL(KIND_ANIM, hd.kind);
  TEST_ASSERT_EQUAL(CODEC_PNG, hd.codec);
  TEST_ASSERT_EQUAL(320, hd.width);
  TEST_ASSERT_EQUAL(172, hd.height);
  TEST_ASSERT_EQUAL(3, hd.frameCount);
  TEST_ASSERT_EQUAL(120, frameAt(CONT_VECS[1].data, 1).durationMs);
  TEST_ASSERT_FALSE(hd.rotate);
  for (const auto& v : CONT_VECS) {
    if (strcmp(v.name, "ok-scroll-landscape-rotate") != 0) continue;
    TEST_ASSERT_EQUAL(CE_OK, validateContainer(v.data, v.len, &hd));
    TEST_ASSERT_TRUE(hd.rotate);
    TEST_ASSERT_TRUE(hd.loop);
    return;
  }
  TEST_FAIL_MESSAGE("rotate vector missing");
}

static void test_container_too_large() {
  static uint8_t big[MAX_FILE_BYTES + 1];
  TEST_ASSERT_EQUAL(CE_TOO_LARGE, validateContainer(big, sizeof big, nullptr));
}

static void hex(char* out, const uint8_t* b, size_t n) {
  for (size_t i = 0; i < n; i++) sprintf(out + i * 2, "%02x", b[i]);
  out[n * 2] = 0;
}

static void test_receiver_script() {
  UploadReceiver rx;
  rx.begin(RX_SIZE, RX_MAX_PAYLOAD, RX_ACK_EVERY);
  for (const auto& s : RX_STEPS) {
    const RxResult r = rx.onChunk(s.data, s.len);
    char got[64], h[16];
    if (r.kind == RX_APPEND) {
      if (r.hasReply) { hex(h, r.reply, 4); snprintf(got, sizeof got, "append+%s", h); } else strcpy(got, "append");
    } else if (r.kind == RX_REPLY) { hex(h, r.reply, 4); snprintf(got, sizeof got, "reply:%s", h); }
    else if (r.kind == RX_ERROR) snprintf(got, sizeof got, "error:%u", r.errorCode);
    else strcpy(got, "ignore");
    TEST_ASSERT_EQUAL_STRING(s.expect, got);
  }
  TEST_ASSERT_TRUE(rx.complete());
}

static void test_chunk_framing() {
  // Reassembling the shared chunks gives back the data.
  UploadReceiver rx;
  rx.begin(sizeof CHUNK_DATA, CHUNK_MAX_PAYLOAD, 4);
  uint8_t out[64];
  size_t n = 0;
  for (size_t i = 0; i < 3; i++) {
    const RxResult r = rx.onChunk(CHUNKS[i], CHUNK_LENS[i]);
    TEST_ASSERT_EQUAL(RX_APPEND, r.kind);
    memcpy(out + n, r.payload, r.payloadLen);
    n += r.payloadLen;
  }
  TEST_ASSERT_EQUAL(sizeof CHUNK_DATA, n);
  TEST_ASSERT_EQUAL_MEMORY(CHUNK_DATA, out, n);
}

static void test_sequence_wrap() {
  UploadReceiver rx;
  const uint32_t size = 70000;
  rx.begin(size, 1, 64);
  uint8_t c[3];
  for (uint32_t i = 0; i < size; i++) {
    c[0] = i & 0xFF; c[1] = (i >> 8) & 0xFF; c[2] = (uint8_t)i;
    TEST_ASSERT_EQUAL(RX_APPEND, rx.onChunk(c, 3).kind);
  }
  TEST_ASSERT_TRUE(rx.complete());
}

static void test_image_dims() {
  // Minimal PNG IHDR
  const uint8_t png[] = {0x89, 'P', 'N', 'G', 13, 10, 26, 10, 0, 0, 0, 13, 'I', 'H', 'D', 'R', 0, 0, 0, 172, 0, 0, 1, 64};
  uint16_t w = 0, h = 0;
  TEST_ASSERT_TRUE(imageDims(png, sizeof png, CODEC_PNG, &w, &h));
  TEST_ASSERT_EQUAL(172, w);
  TEST_ASSERT_EQUAL(320, h);
  // JPEG: SOI, APP0 (len 4), SOF0 with 320x172
  const uint8_t jpg[] = {0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 0, 0, 0xFF, 0xC0, 0, 11, 8, 0, 172, 1, 64, 3, 1, 0x11, 0};
  TEST_ASSERT_TRUE(imageDims(jpg, sizeof jpg, CODEC_JPEG, &w, &h));
  TEST_ASSERT_EQUAL(320, w);
  TEST_ASSERT_EQUAL(172, h);
  // Progressive JPEG is refused (the decoder can't handle it)
  const uint8_t prog[] = {0xFF, 0xD8, 0xFF, 0xC2, 0, 11, 8, 0, 172, 1, 64, 3, 1, 0x11, 0};
  TEST_ASSERT_FALSE(imageDims(prog, sizeof prog, CODEC_JPEG, &w, &h));
  // Truncated
  TEST_ASSERT_FALSE(imageDims(jpg, 10, CODEC_JPEG, &w, &h));
  TEST_ASSERT_FALSE(imageDims(png, 20, CODEC_PNG, &w, &h));
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_crc_vectors);
  RUN_TEST(test_crc_incremental);
  RUN_TEST(test_container_vectors);
  RUN_TEST(test_container_parsed_fields);
  RUN_TEST(test_container_too_large);
  RUN_TEST(test_receiver_script);
  RUN_TEST(test_chunk_framing);
  RUN_TEST(test_sequence_wrap);
  RUN_TEST(test_image_dims);
  return UNITY_END();
}

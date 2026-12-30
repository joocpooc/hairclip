// Limits shared with the web app (web/src/core/constants.ts). Keep in sync.
#pragma once
#include <stdint.h>

namespace hcl {

constexpr uint16_t SCREEN_W = 172;
constexpr uint16_t SCREEN_H = 320;

constexpr uint32_t HEADER_SIZE = 32;
constexpr uint32_t FRAME_ENTRY_SIZE = 12;
constexpr uint8_t CONTAINER_VERSION = 1;

constexpr uint32_t MAX_FILE_BYTES = 2u * 1024u * 1024u;
constexpr uint16_t MAX_FRAMES = 300;
constexpr uint16_t MIN_FRAME_MS = 20;
constexpr uint16_t MAX_FRAME_MS = 60000;
constexpr uint32_t MAX_STRIP_PIXELS = 8192u * 172u;
constexpr uint16_t MIN_SCROLL_SPEED = 1;
constexpr uint16_t MAX_SCROLL_SPEED = 1000;
constexpr uint32_t MIN_FRAME_BYTES = 8;

constexpr uint8_t PROTO_VERSION = 1;
constexpr uint8_t MAX_PLAYLIST = 100;
constexpr uint8_t LIST_PAGE = 60;
constexpr uint16_t MAX_CONTROL_LEN = 512;

enum Kind : uint8_t { KIND_STILL = 0, KIND_ANIM = 1, KIND_SCROLL = 2 };
enum Codec : uint8_t { CODEC_JPEG = 1, CODEC_PNG = 2 };

}  // namespace hcl

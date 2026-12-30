#include "player.h"
#include <Arduino.h>
#include "display.h"
#include "hcl_core.h"
#include "storage.h"
#include "ui.h"
#include "default_anim.h"

namespace player {
void (*onEnd)() = nullptr;
}

namespace {
uint8_t* file_ = nullptr;
size_t fileLen_ = 0;
hcl::Header hdr_{};
uint32_t id_ = 0;
LGFX_Sprite content_(&display::lcd());
LGFX_Sprite turned_(&display::lcd());  // the other orientation, for "rotate" items (allocated on demand)
bool haveContent_ = false;
uint16_t frame_ = 0;
int32_t decodedFrame_ = -1;
uint32_t frameStart_ = 0;
uint32_t t0_ = 0;
bool drewOnce_ = false;

constexpr uint32_t SCROLL_TICK_MS = 33;
constexpr uint32_t DEFAULT_TICK_MS = 40;
constexpr uint32_t IDLE_MS = 1000;

void freeAll() {
  content_.deleteSprite();
  turned_.deleteSprite();
  haveContent_ = false;
  if (file_) free(file_);
  file_ = nullptr;
  fileLen_ = 0;
  decodedFrame_ = -1;
}

bool decode(uint16_t i) {
  if (decodedFrame_ == i) return true;
  const hcl::Frame f = hcl::frameAt(file_, i);
  uint16_t w, h;
  // Never hand the decoder something whose real size differs from what we allocated.
  if (!hcl::imageDims(file_ + f.offset, f.size, hdr_.codec, &w, &h) || w != hdr_.width || h != hdr_.height) return false;
  content_.fillScreen(hdr_.bg565);
  const bool ok = hdr_.codec == hcl::CODEC_JPEG ? content_.drawJpg(file_ + f.offset, f.size, 0, 0)
                                                : content_.drawPng(file_ + f.offset, f.size, 0, 0);
  if (ok) decodedFrame_ = i;
  return ok;
}

/** Scale to fit (never up), centred: the same rule as the web preview. */
float fitScale(int W, int H, int w, int h) {
  float s = min((float)W / w, (float)H / h);
  return s > 1.f ? 1.f : s;
}

/** True if the item is turned 90° clockwise to fill this screen (same rule as web/src/render/player.ts). */
bool rotates(int W, int H) {
  const bool itemLandscape = hdr_.kind == hcl::KIND_SCROLL ? hdr_.height == 172 : hdr_.width > hdr_.height;
  return hdr_.rotate && itemLandscape != (W > H);
}

void composeInto(LGFX_Sprite& fb, uint32_t now) {
  const int W = fb.width(), H = fb.height();
  fb.fillScreen(hdr_.bg565);
  if (hdr_.kind == hcl::KIND_SCROLL) {
    const float s = hdr_.height > H ? (float)H / hdr_.height : 1.f;  // a strip made for the other orientation is scaled to fit
    const int sw = (int)(hdr_.width * s), sh = (int)(hdr_.height * s);
    const uint32_t x = (uint32_t)(((uint64_t)(now - t0_) * hdr_.scrollSpeed / 1000) % (uint32_t)sw);
    const int y = (H - sh) / 2;
    if (s >= 1.f) {
      content_.pushSprite(&fb, -(int)x, y);
      if ((int)(sw - x) < W) content_.pushSprite(&fb, sw - (int)x, y);
    } else {
      content_.pushRotateZoom(&fb, -(int)x + sw / 2.f, y + sh / 2.f, 0, s, s);
      if ((int)(sw - x) < W) content_.pushRotateZoom(&fb, sw - (int)x + sw / 2.f, y + sh / 2.f, 0, s, s);
    }
    return;
  }
  if (hdr_.width == W && hdr_.height == H) content_.pushSprite(&fb, 0, 0);
  else {
    const float s = fitScale(W, H, hdr_.width, hdr_.height);
    content_.pushRotateZoom(&fb, W / 2.f, H / 2.f, 0, s, s);
  }
}

void compose(uint32_t now) {
  auto& fb = display::fb();
  const int W = fb.width(), H = fb.height();
  if (!rotates(W, H)) { composeInto(fb, now); return; }
  if (turned_.width() != H || turned_.height() != W) {
    turned_.deleteSprite();
    turned_.setPsram(true);
    turned_.setColorDepth(16);
    if (!turned_.createSprite(H, W)) { composeInto(fb, now); return; }  // no memory: letterbox instead
  }
  composeInto(turned_, now);
  fb.fillScreen(hdr_.bg565);
  turned_.pushRotateZoom(&fb, W / 2.f, H / 2.f, 90, 1, 1);
}

}  // namespace

namespace player {

void begin() {}

uint32_t current() { return id_; }

void release() { freeAll(); }

void showDefault() {
  freeAll();
  id_ = 0;
  t0_ = millis();
  drewOnce_ = false;
}

bool show(uint32_t id) {
  freeAll();
  id_ = 0;
  size_t len = 0;
  uint8_t* buf = storage::load(id, &len);
  if (!buf) { showDefault(); return false; }
  // Files are re-validated on load: flash contents are not trusted either.
  if (hcl::validateContainer(buf, len, &hdr_) != hcl::CE_OK) { free(buf); showDefault(); return false; }
  file_ = buf;
  fileLen_ = len;
  content_.setPsram(true);
  content_.setColorDepth(16);
  if (!content_.createSprite(hdr_.width, hdr_.height)) { freeAll(); showDefault(); return false; }
  haveContent_ = true;
  if (!decode(0)) { freeAll(); showDefault(); return false; }
  id_ = id;
  frame_ = 0;
  t0_ = frameStart_ = millis();
  drewOnce_ = false;
  return true;
}

void relayout() { drewOnce_ = false; }

uint32_t tick(uint32_t now, bool force) {
  // show() may have started the item after the caller sampled `now`.
  if ((int32_t)(now - frameStart_) < 0) now = frameStart_;
  if ((int32_t)(now - t0_) < 0) now = t0_;
  auto& fb = display::fb();
  const bool overlay = ui::active(now);
  if (!haveContent_) {
    defaultanim::draw(fb, now);
    ui::draw(fb, now);
    display::push();
    return DEFAULT_TICK_MS;
  }
  uint32_t wait = IDLE_MS;
  bool due = force || !drewOnce_;
  if (hdr_.kind == hcl::KIND_ANIM) {
    hcl::Frame f = hcl::frameAt(file_, frame_);
    while ((uint32_t)(now - frameStart_) >= f.durationMs) {
      const bool last = frame_ == hdr_.frameCount - 1;
      if (last && !hdr_.loop) { if (onEnd) onEnd(); break; }
      frameStart_ += f.durationMs;
      frame_ = last ? 0 : frame_ + 1;
      if ((uint32_t)(now - frameStart_) > 5000) frameStart_ = now;  // fell far behind (e.g. slept)
      f = hcl::frameAt(file_, frame_);
      due = true;
    }
    const uint32_t elapsed = now - frameStart_;
    wait = elapsed < f.durationMs ? f.durationMs - elapsed : 0;
  } else if (hdr_.kind == hcl::KIND_SCROLL) {
    due = true;
    wait = SCROLL_TICK_MS;
  }
  if (overlay) { due = true; if (wait > 100) wait = 100; }
  if (!due) return wait;
  if (hdr_.kind == hcl::KIND_ANIM && !decode(frame_)) { showDefault(); return 0; }
  compose(now);
  ui::draw(fb, now);
  display::push();
  drewOnce_ = true;
  return wait;
}

}  // namespace player

#include "ui.h"
#include <Arduino.h>
#include "config.h"

namespace {
char l1_[32], l2_[32];
uint32_t msgUntil_ = 0;
uint32_t passkey_ = 0;
bool hasPasskey_ = false;
uint32_t held_ = 0;
int progress_ = -1;

void band(LGFX_Sprite& fb, int h) {
  const int y = (fb.height() - h) / 2;
  fb.fillRect(0, y, fb.width(), h, 0x18C3);  // dark grey
  fb.drawFastHLine(0, y, fb.width(), 0xE24F);
  fb.drawFastHLine(0, y + h - 1, fb.width(), 0xE24F);
}
void centred(LGFX_Sprite& fb, const char* s, int dy, const lgfx::IFont* font, uint16_t color = TFT_WHITE) {
  fb.setFont(font);
  fb.setTextColor(color);
  fb.setTextDatum(lgfx::middle_center);
  fb.drawString(s, fb.width() / 2, fb.height() / 2 + dy);
}
}  // namespace

namespace ui {

void message(const char* a, const char* b, uint32_t ms) {
  strlcpy(l1_, a ? a : "", sizeof l1_);
  strlcpy(l2_, b ? b : "", sizeof l2_);
  msgUntil_ = millis() + ms;
}
void showPasskey(uint32_t pk) { passkey_ = pk; hasPasskey_ = true; }
void clearPasskey() { hasPasskey_ = false; }
void setHold(uint32_t ms) { held_ = ms; }
void setProgress(int pct) { progress_ = pct; }

bool active(uint32_t now) {
  return held_ >= HOLD_PAIR_MS || hasPasskey_ || progress_ >= 0 || (int32_t)(msgUntil_ - now) > 0;
}

bool draw(LGFX_Sprite& fb, uint32_t now) {
  if (held_ >= HOLD_PAIR_MS) {
    band(fb, 90);
    const uint32_t left = held_ >= HOLD_ERASE_MS ? 0 : (HOLD_ERASE_MS - held_ + 999) / 1000;
    if (left == 0) { centred(fb, "Erasing...", 0, &fonts::FreeSansBold9pt7b); return true; }
    char b[24];
    snprintf(b, sizeof b, "Erase in %lu", (unsigned long)left);
    centred(fb, "Release: pair phone", -22, &fonts::FreeSans9pt7b);
    centred(fb, b, 6, &fonts::FreeSansBold12pt7b, 0xFBEA);
    const int w = fb.width() - 40;
    const int fill = (int)((uint64_t)w * (held_ - HOLD_PAIR_MS) / (HOLD_ERASE_MS - HOLD_PAIR_MS));
    fb.drawRect(20, fb.height() / 2 + 28, w, 6, TFT_WHITE);
    fb.fillRect(20, fb.height() / 2 + 28, fill, 6, 0xFBEA);
    return true;
  }
  if (hasPasskey_) {
    band(fb, 96);
    char b[8];
    snprintf(b, sizeof b, "%06lu", (unsigned long)(passkey_ % 1000000));
    centred(fb, "Pairing code", -26, &fonts::FreeSans9pt7b);
    centred(fb, b, 12, &fonts::FreeMonoBold18pt7b);
    return true;
  }
  if (progress_ >= 0) {
    band(fb, 70);
    char b[24];
    snprintf(b, sizeof b, "Receiving %d%%", progress_);
    centred(fb, b, -10, &fonts::FreeSans9pt7b);
    const int w = fb.width() - 40;
    fb.drawRect(20, fb.height() / 2 + 10, w, 8, TFT_WHITE);
    fb.fillRect(20, fb.height() / 2 + 10, w * progress_ / 100, 8, 0xE24F);
    return true;
  }
  if ((int32_t)(msgUntil_ - now) > 0) {
    band(fb, l2_[0] ? 70 : 48);
    if (l2_[0]) {
      centred(fb, l1_, -12, &fonts::FreeSansBold9pt7b);
      centred(fb, l2_, 14, &fonts::FreeSans9pt7b);
    } else centred(fb, l1_, 0, &fonts::FreeSansBold9pt7b);
    return true;
  }
  return false;
}

void fullScreen(const char* a, const char* b) {
  auto& fb = display::fb();
  fb.fillScreen(TFT_BLACK);
  centred(fb, a, b ? -12 : 0, &fonts::FreeSansBold9pt7b);
  if (b) centred(fb, b, 14, &fonts::FreeSans9pt7b);
  display::push();
}

}  // namespace ui

#include "buttons.h"
#include <Arduino.h>
#include "config.h"

namespace {
bool stable_ = false;      // debounced state (true = pressed)
bool raw_ = false;
uint32_t rawSince_ = 0;
uint32_t downAt_ = 0;
bool eraseFired_ = false;
uint32_t pendingClickAt_ = 0;  // first click waiting for a possible second
constexpr uint32_t CLICK_MAX_MS = 600;
}  // namespace

namespace buttons {

void begin() {
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  stable_ = raw_ = digitalRead(BUTTON_PIN) == LOW;
  // Held through boot (e.g. waking from sleep): ignore until released.
  eraseFired_ = stable_;
}

bool isDown() { return stable_; }

bool busy() { return stable_ || raw_ != stable_ || pendingClickAt_ != 0; }

uint32_t heldMs(uint32_t now) { return stable_ && !eraseFired_ ? now - downAt_ : 0; }

Event poll(uint32_t now) {
  const bool r = digitalRead(BUTTON_PIN) == LOW;
  if (r != raw_) { raw_ = r; rawSince_ = now; }
  if (r != stable_ && now - rawSince_ >= DEBOUNCE_MS) {
    stable_ = r;
    if (stable_) {
      downAt_ = now;
    } else {
      const uint32_t held = now - downAt_;
      const bool ignored = eraseFired_;
      eraseFired_ = false;
      if (ignored) return NONE;
      if (held >= CLICK_MAX_MS) pendingClickAt_ = 0;  // a long press is never part of a double press
      if (held >= HOLD_PAIR_MS) return HOLD_PAIR;
      if (held < CLICK_MAX_MS) {
        if (pendingClickAt_ && now - pendingClickAt_ <= DOUBLE_PRESS_MS + CLICK_MAX_MS) { pendingClickAt_ = 0; return DOUBLE; }
        pendingClickAt_ = now;
      }
    }
  }
  if (stable_ && !eraseFired_ && now - downAt_ >= HOLD_ERASE_MS) { eraseFired_ = true; pendingClickAt_ = 0; return HOLD_ERASE; }
  if (pendingClickAt_ && !stable_ && now - pendingClickAt_ > DOUBLE_PRESS_MS) { pendingClickAt_ = 0; return CLICK; }
  return NONE;
}

}  // namespace buttons

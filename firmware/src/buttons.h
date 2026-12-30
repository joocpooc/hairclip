#pragma once
#include <stdint.h>

namespace buttons {
enum Event : uint8_t { NONE, CLICK, DOUBLE, HOLD_PAIR, HOLD_ERASE };
void begin();
/** Debounced gesture detection. Call often. */
Event poll(uint32_t now);
/** How long the button has been held right now (0 if released). */
uint32_t heldMs(uint32_t now);
bool isDown();
}  // namespace buttons

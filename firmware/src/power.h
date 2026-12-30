// Power: deep sleep ("off", woken by the button) and resting between frames.
#pragma once
#include <stdint.h>

namespace power {
void begin();
/** Enter deep sleep after `delayMs` (lets a BLE reply go out first). */
void requestDeepSleep(uint32_t delayMs);
void tick(uint32_t now);
/** Wait up to `ms` for the next deadline, sleeping lightly when possible. */
void idle(uint32_t ms);
/** True if a USB host is connected (serial console in use). */
bool usbConnected();
}  // namespace power

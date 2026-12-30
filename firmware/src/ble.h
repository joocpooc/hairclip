// Bluetooth LE link: GATT service, security/pairing policy, advertising window.
// Transports bytes only; protocol logic lives in app.cpp.
#pragma once
#include <stddef.h>
#include <stdint.h>

namespace ble {
void begin();
/** Turn Bluetooth on (advertising) for `ms`. Extends the window if already on. */
void enable(uint32_t ms);
/** Allow a new phone to pair for PAIRING_WINDOW_MS (also turns Bluetooth on). */
void openPairing();
bool pairingOpen();
bool isOn();
/** True once a bonded, authenticated phone is connected. */
bool isReady();
uint16_t mtu();
/** Sends a status message (notify, or MORE + readable value if it doesn't fit). */
void send(const uint8_t* data, size_t len);
void disconnect();
/** Call from loop(): timers for the advertising/pairing windows and auth timeout. */
void tick(uint32_t now);
void eraseBonds();
/** Fully stop the stack (before deep sleep). */
void shutdown();
}  // namespace ble

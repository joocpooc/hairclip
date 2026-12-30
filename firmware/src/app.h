// Application logic: protocol handling, playlist, button gestures, sleep timer.
// BLE callbacks only enqueue; everything runs in the Arduino loop task.
#pragma once
#include <stddef.h>
#include <stdint.h>

namespace app {
enum MsgKind : uint8_t { MSG_CONTROL = 1, MSG_DATA = 2, MSG_LINK_UP = 3, MSG_LINK_DOWN = 4 };

void begin();
void loop();
/** Thread-safe: called from the BLE task. Drops (returns false) if the queue is full. */
bool enqueue(MsgKind kind, const uint8_t* data, size_t len);

// Shared with the serial console.
void showItem(uint32_t id);
void next(bool random = false);
void applySettings();
void factoryReset();
void noteActivity();
}  // namespace app

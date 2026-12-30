// M4 placeholder: Bluetooth is implemented in M5.
#include "ble.h"
namespace ble {
void begin() {}
void enable(uint32_t) {}
void openPairing() {}
bool pairingOpen() { return false; }
bool isOn() { return false; }
bool isReady() { return false; }
uint16_t mtu() { return 23; }
void send(const uint8_t*, size_t) {}
void disconnect() {}
void tick(uint32_t) {}
void eraseBonds() {}
void shutdown() {}
}  // namespace ble

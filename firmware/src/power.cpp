#include "power.h"
#include <Arduino.h>
#include <esp_sleep.h>
#include "battery.h"
#include "ble.h"
#include "config.h"
#include "display.h"
#include "ui.h"

namespace {
uint32_t sleepAt_ = 0;
bool sleepPending_ = false;
uint32_t lastBatCheck_ = 0;

[[noreturn]] void deepSleepNow() {
  ui::fullScreen("Sleeping", "Press the button to wake");
  delay(1200);
  ble::shutdown();
  display::powerOff();
  // Wait for the button to be released so it doesn't wake us straight away.
  while (digitalRead(BUTTON_PIN) == LOW) delay(10);
  esp_sleep_enable_ext0_wakeup((gpio_num_t)BUTTON_PIN, 0);
  esp_deep_sleep_start();
  for (;;) {}
}
}  // namespace

namespace power {

void begin() {}

bool usbConnected() {
#if ARDUINO_USB_CDC_ON_BOOT
  return (bool)Serial;  // HW CDC: true while a host has the port open
#else
  return false;
#endif
}

void requestDeepSleep(uint32_t delayMs) {
  if (sleepPending_) return;
  sleepPending_ = true;
  sleepAt_ = millis() + delayMs;
}

void tick(uint32_t now) {
  if (sleepPending_ && (int32_t)(now - sleepAt_) >= 0) deepSleepNow();
#if LOW_BATTERY_SHUTDOWN
  if (now - lastBatCheck_ > 60000) {
    lastBatCheck_ = now;
    const uint16_t mv = battery::readMv();
    if (mv > 2500 && mv < LOW_BATTERY_MV) { ui::message("Battery low", "Turning off", 3000); requestDeepSleep(3000); }
  }
#else
  (void)now;
  (void)lastBatCheck_;
#endif
}

void idle(uint32_t ms) {
  if (ms == 0) { yield(); return; }
  delay(ms);  // FreeRTOS idle: the CPU waits for interrupts
}

}  // namespace power

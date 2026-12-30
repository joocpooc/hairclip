#include "power.h"
#include <Arduino.h>
#include <driver/gpio.h>
#include <esp_sleep.h>
#include "battery.h"
#include "ble.h"
#include "buttons.h"
#include "config.h"
#include "display.h"
#include "ui.h"

namespace {
uint32_t sleepAt_ = 0;
bool sleepPending_ = false;
uint32_t lastBatCheck_ = 0;
bool usbPower_ = true;   // assume USB until measured: never light-sleep by mistake
uint32_t usbCheckedAt_ = 0;
bool usbChecked_ = false;
constexpr uint32_t NO_LIGHT_SLEEP_AFTER_BOOT_MS = 30000;  // easy flashing/console right after reset

// Light sleep is used only on battery, with no USB host, Bluetooth off and nothing to animate soon.
bool onUsbPower(uint32_t now) {
  if (!usbChecked_ || now - usbCheckedAt_ > 10000) {
    usbChecked_ = true;
    usbCheckedAt_ = now;
    usbPower_ = battery::readMv() >= USB_POWER_MV;
  }
  return usbPower_;
}

[[noreturn]] void deepSleepNow() {
  ui::fullScreen("Sleeping", "Press the button to wake");
  delay(1200);
  ble::shutdown();
  display::powerOff();
  // Keep the backlight transistor off while asleep (LEDC stops in deep sleep).
  pinMode(LCD_PIN_BL, OUTPUT);
  digitalWrite(LCD_PIN_BL, LOW);
  gpio_hold_en((gpio_num_t)LCD_PIN_BL);
  gpio_deep_sleep_hold_en();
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
#if POWER_LIGHT_SLEEP
  const uint32_t now = millis();
  if (ms >= 30 && now > NO_LIGHT_SLEEP_AFTER_BOOT_MS && !sleepPending_ && !ble::isOn() && !buttons::busy() &&
      !usbConnected() && !onUsbPower(now)) {
    display::waitIdle();
    esp_sleep_enable_timer_wakeup((uint64_t)ms * 1000ULL);
    gpio_wakeup_enable((gpio_num_t)BUTTON_PIN, GPIO_INTR_LOW_LEVEL);  // a press wakes us at once
    esp_sleep_enable_gpio_wakeup();
    esp_light_sleep_start();  // millis() keeps counting; screen and backlight stay on
    esp_sleep_disable_wakeup_source(ESP_SLEEP_WAKEUP_TIMER);
    return;
  }
#endif
  delay(ms > 20 ? 20 : ms);  // FreeRTOS idle; short so the button is polled often
}

}  // namespace power

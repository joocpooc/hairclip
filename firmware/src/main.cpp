// Hairclip firmware entry point. See PLAN.md and PROTOCOL.md.
#include <Arduino.h>
#include "app.h"
#include "battery.h"
#include "ble.h"
#include "buttons.h"
#include "config.h"
#include "display.h"
#include "player.h"
#include "power.h"
#include "serial_cmd.h"
#include "settings.h"
#include "storage.h"
#include "ui.h"

void setup() {
  Serial.setRxBufferSize(8192);
  Serial.begin(115200);
  // The on-board RGB LED stays off. Wi-Fi is never initialised (nothing here touches it).
  rgbLedWrite(RGB_LED_PIN, 0, 0, 0);

  settings::begin();
  buttons::begin();
  battery::begin();
  power::begin();
  if (!display::begin()) Serial.println("display: frame buffer allocation failed (PSRAM?)");
  if (!storage::begin()) {
    Serial.println("storage: mount failed");
    ui::fullScreen("Storage error", "Hold button 15 s to reset");
  }
  player::begin();
  app::begin();
  ble::begin();
  ble::enable(BLE_WINDOW_MS);  // listen for the phone for a while after power-on
  serialcmd::begin();
  Serial.printf("Hairclip %d.%d.%d ready. Type 'help'.\n", FW_VERSION_MAJOR, FW_VERSION_MINOR, FW_VERSION_PATCH);
}

void loop() {
  serialcmd::poll();
  app::loop();
}

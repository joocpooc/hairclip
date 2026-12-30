#include "battery.h"
#include <Arduino.h>
#include "config.h"

namespace battery {

void begin() {
  analogReadResolution(12);
  analogSetPinAttenuation(BAT_ADC_PIN, ADC_11db);
}

uint16_t readMv() {
  uint32_t sum = 0;
  for (int i = 0; i < 8; i++) sum += analogReadMilliVolts(BAT_ADC_PIN);
  const float mv = (sum / 8.0f) * BAT_DIVIDER / BAT_CORRECTION;
  return mv > 65535 ? 65535 : (uint16_t)mv;
}

}  // namespace battery

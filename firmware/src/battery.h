#pragma once
#include <stdint.h>
namespace battery {
void begin();
/** Battery voltage in mV (averaged). See config.h for calibration notes. */
uint16_t readMv();
}

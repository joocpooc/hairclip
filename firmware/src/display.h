#pragma once
#define LGFX_USE_V1
#include <LovyanGFX.hpp>

namespace display {
bool begin();
/** Logical screen size for the current orientation. */
int width();
int height();
void setOrientation(bool landscape, bool flip);
void setBrightness(uint8_t pct);
/** Full-screen frame buffer in PSRAM. Draw here, then push(). */
LGFX_Sprite& fb();
/** Sends the whole frame buffer to the panel in one transfer. */
void push();
/** Backlight off and panel sleep (for deep sleep). */
void powerOff();
/** Waits for any pending SPI/DMA transfer (before light sleep). */
void waitIdle();
LGFX_Device& lcd();
}  // namespace display

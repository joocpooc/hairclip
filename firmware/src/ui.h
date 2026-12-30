// Overlays drawn on top of content: messages, pairing code, hold countdown, upload progress.
#pragma once
#include <stdint.h>
#include "display.h"

namespace ui {
void message(const char* line1, const char* line2 = nullptr, uint32_t ms = 2000);
void showPasskey(uint32_t passkey);
void clearPasskey();
void setHold(uint32_t heldMs);       // 0 clears
void setProgress(int pct);           // -1 clears
/** Draws any active overlay. Returns true if something was drawn. */
bool draw(LGFX_Sprite& fb, uint32_t now);
/** True while an overlay is visible and needs periodic redraws. */
bool active(uint32_t now);
/** Draws a full-screen notice and pushes it immediately (e.g. before erase/sleep). */
void fullScreen(const char* line1, const char* line2 = nullptr);
}  // namespace ui

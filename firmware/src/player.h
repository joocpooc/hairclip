// Plays one item (still, animation or scrolling strip) into the frame buffer, like
// web/src/render/player.ts. The whole file is held in PSRAM; frames are decoded into a
// PSRAM sprite and the full screen is pushed at once.
#pragma once
#include <stdint.h>

namespace player {
void begin();
/** Loads and shows an item. Falls back to the default animation if it can't. */
bool show(uint32_t id);
void showDefault();
uint32_t current();
/** Frees content memory (e.g. before verifying a large upload). */
void release();
/** Re-layout after an orientation change. */
void relayout();
/** Draws if a frame is due (or `force`). Returns ms until it next needs to run. */
uint32_t tick(uint32_t now, bool force = false);
/** Called when a non-looping animation reaches its end. */
extern void (*onEnd)();
}  // namespace player

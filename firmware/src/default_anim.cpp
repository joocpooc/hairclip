#include "default_anim.h"
#include <math.h>

namespace {
uint16_t hsl565(float h, float s, float l) {
  h = fmodf(h, 360.f);
  const float c = (1 - fabsf(2 * l - 1)) * s;
  const float x = c * (1 - fabsf(fmodf(h / 60.f, 2) - 1));
  const float m = l - c / 2;
  float r, g, b;
  if (h < 60) { r = c; g = x; b = 0; } else if (h < 120) { r = x; g = c; b = 0; }
  else if (h < 180) { r = 0; g = c; b = x; } else if (h < 240) { r = 0; g = x; b = c; }
  else if (h < 300) { r = x; g = 0; b = c; } else { r = c; g = 0; b = x; }
  const uint8_t R = (uint8_t)((r + m) * 255), G = (uint8_t)((g + m) * 255), B = (uint8_t)((b + m) * 255);
  return lgfx::color565(R, G, B);
}
}  // namespace

namespace defaultanim {

void draw(LGFX_Sprite& fb, uint32_t nowMs) {
  const int W = fb.width(), H = fb.height();
  fb.fillScreen(TFT_BLACK);
  const float t = nowMs / 1000.f;
  const float hue = fmodf(t * 40.f, 360.f);
  const float pulse = 1 + 0.08f * sinf(t * (float)M_PI * 2 * 0.8f);
  const float r = (W < H ? W : H) * 0.22f * pulse;
  const float cx = W / 2.f, cy = H / 2.f - r * 0.15f;
  const uint16_t col = hsl565(hue, 0.85f, 0.62f);
  fb.fillCircle((int)(cx - r * 0.5f), (int)cy, (int)(r * 0.55f), col);
  fb.fillCircle((int)(cx + r * 0.5f), (int)cy, (int)(r * 0.55f), col);
  fb.fillTriangle((int)(cx - r * 1.03f), (int)(cy + r * 0.2f), (int)(cx + r * 1.03f), (int)(cy + r * 0.2f), (int)cx, (int)(cy + r * 1.25f), col);
  for (int i = 0; i < 10; i++) {
    const int sx = ((i * 73) % 100) * W / 100, sy = ((i * 41 + 17) % 100) * H / 100;
    const float a = 0.5f + 0.5f * sinf(t * 3 + i * 1.7f);
    const uint16_t c = hsl565(hue + i * 36, 0.9f, (50 + a * 30) / 100.f);
    const int s = 1 + (int)roundf(a * 2);
    fb.fillRect(sx - s, sy, s * 2 + 1, 1, c);
    fb.fillRect(sx, sy - s, 1, s * 2 + 1, c);
  }
}

}  // namespace defaultanim

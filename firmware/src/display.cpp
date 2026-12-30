#include "display.h"
#include <driver/ledc.h>
#include "config.h"

namespace {

class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_ST7789 panel_;
  lgfx::Bus_SPI bus_;

 public:
  LGFX() {
    {
      auto c = bus_.config();
      c.spi_host = SPI2_HOST;
      c.spi_mode = 0;
      c.freq_write = LCD_SPI_HZ;
      c.freq_read = 16000000;
      c.spi_3wire = false;
      c.use_lock = true;
      c.dma_channel = SPI_DMA_CH_AUTO;
      c.pin_sclk = LCD_PIN_SCLK;
      c.pin_mosi = LCD_PIN_MOSI;
      c.pin_miso = -1;
      c.pin_dc = LCD_PIN_DC;
      bus_.config(c);
      panel_.setBus(&bus_);
    }
    {
      auto c = panel_.config();
      c.pin_cs = LCD_PIN_CS;
      c.pin_rst = LCD_PIN_RST;
      c.pin_busy = -1;
      c.memory_width = LCD_MEM_W;
      c.memory_height = LCD_MEM_H;
      c.panel_width = LCD_PANEL_W;
      c.panel_height = LCD_PANEL_H;
      c.offset_x = LCD_OFFSET_X;
      c.offset_y = LCD_OFFSET_Y;
      c.offset_rotation = 0;
      c.readable = false;
      c.invert = LCD_INVERT;
      c.rgb_order = LCD_BGR;
      c.dlen_16bit = false;
      c.bus_shared = false;
      panel_.config(c);
    }
    setPanel(&panel_);
  }
};

LGFX lcd_;
LGFX_Sprite fb_(&lcd_);
bool ok_ = false;

// Backlight PWM on the IDF LEDC driver, clocked from RC_FAST and kept alive in light sleep
// (LovyanGFX's Light_PWM uses the APB clock, which stops in light sleep and would flicker).
constexpr ledc_channel_t BL_CH = LEDC_CHANNEL_0;
constexpr uint32_t BL_MAX = (1u << 10) - 1;

void backlightBegin() {
  gpio_hold_dis((gpio_num_t)LCD_PIN_BL);  // released after deep sleep (see power.cpp)
  ledc_timer_config_t t = {};
  t.speed_mode = LEDC_LOW_SPEED_MODE;
  t.duty_resolution = LEDC_TIMER_10_BIT;
  t.timer_num = LEDC_TIMER_0;
  t.freq_hz = LCD_BL_PWM_HZ;
  t.clk_cfg = LEDC_USE_RC_FAST_CLK;
  ledc_timer_config(&t);
  ledc_channel_config_t c = {};
  c.gpio_num = LCD_PIN_BL;
  c.speed_mode = LEDC_LOW_SPEED_MODE;
  c.channel = BL_CH;
  c.timer_sel = LEDC_TIMER_0;
  c.duty = 0;
  c.hpoint = 0;
  c.sleep_mode = LEDC_SLEEP_MODE_KEEP_ALIVE;
  ledc_channel_config(&c);
}

void backlight(uint32_t duty) {
  ledc_set_duty(LEDC_LOW_SPEED_MODE, BL_CH, duty > BL_MAX ? BL_MAX : duty);
  ledc_update_duty(LEDC_LOW_SPEED_MODE, BL_CH);
}

bool makeFb() {
  fb_.deleteSprite();
  fb_.setPsram(true);
  fb_.setColorDepth(16);
  return fb_.createSprite(lcd_.width(), lcd_.height()) != nullptr;
}

}  // namespace

namespace display {

bool begin() {
  backlightBegin();  // off until the first frame (avoids a white flash)
  lcd_.init();
  lcd_.setRotation(0);
  lcd_.fillScreen(TFT_BLACK);
  ok_ = makeFb();
  return ok_;
}

int width() { return lcd_.width(); }
int height() { return lcd_.height(); }

void setOrientation(bool landscape, bool flip) {
  // LovyanGFX rotations: 0 portrait, 1 landscape, 2 portrait 180°, 3 landscape 180°.
  const uint8_t r = (landscape ? 1 : 0) + (flip ? 2 : 0);
  if (lcd_.getRotation() == r && ok_) return;
  lcd_.setRotation(r);
  lcd_.fillScreen(TFT_BLACK);
  ok_ = makeFb();
}

void setBrightness(uint8_t pct) {
  if (pct > MAX_BRIGHTNESS) pct = MAX_BRIGHTNESS;
  if (pct < MIN_BRIGHTNESS) pct = MIN_BRIGHTNESS;
  backlight((uint32_t)pct * BL_MAX / 100);
}

LGFX_Sprite& fb() { return fb_; }

void push() {
  if (ok_) fb_.pushSprite(0, 0);
}

void powerOff() {
  backlight(0);
  lcd_.sleep();
}

void waitIdle() { lcd_.waitDMA(); }

LGFX_Device& lcd() { return lcd_; }

}  // namespace display

#include "display.h"
#include "config.h"

namespace {

class LGFX : public lgfx::LGFX_Device {
  lgfx::Panel_ST7789 panel_;
  lgfx::Bus_SPI bus_;
  lgfx::Light_PWM light_;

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
    {
      auto c = light_.config();
      c.pin_bl = LCD_PIN_BL;
      c.invert = false;
      c.freq = LCD_BL_PWM_HZ;
      c.pwm_channel = 0;
      light_.config(c);
      panel_.setLight(&light_);
    }
    setPanel(&panel_);
  }
};

LGFX lcd_;
LGFX_Sprite fb_(&lcd_);
bool ok_ = false;

bool makeFb() {
  fb_.deleteSprite();
  fb_.setPsram(true);
  fb_.setColorDepth(16);
  return fb_.createSprite(lcd_.width(), lcd_.height()) != nullptr;
}

}  // namespace

namespace display {

bool begin() {
  lcd_.init();
  lcd_.setBrightness(0);  // avoid a white flash before the first frame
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
  lcd_.setBrightness((uint8_t)((uint16_t)pct * 255 / 100));
}

LGFX_Sprite& fb() { return fb_; }

void push() {
  if (ok_) fb_.pushSprite(0, 0);
}

void powerOff() {
  lcd_.setBrightness(0);
  lcd_.sleep();
}

LGFX_Device& lcd() { return lcd_; }

}  // namespace display

// Hardware configuration for the Waveshare ESP32-S3-LCD-1.47B, plus feature flags.
//
// Sources (downloaded 2026-12-27):
//   [W] https://www.waveshare.com/wiki/ESP32-S3-LCD-1.47B
//   [S] ESP32-S3-LCD-1.47B_schematic_diagram.pdf
//   [D] ESP32-S3-LCD-1.47B-Demo.zip, Arduino/examples/LVGL_Arduino/*.h
//
// Items marked UNCONFIRMED are reasonable defaults that must be checked on the real board
// (see README.md, "Hardware test checklist").
#pragma once

// ---------------- LCD (ST7789, 172x320, 262K colours) ----------------
#define LCD_PIN_MOSI 45   // [W][D][S]
#define LCD_PIN_SCLK 40   // [W][D][S]
#define LCD_PIN_CS   42   // [W][D][S]
#define LCD_PIN_DC   41   // [W][D][S]
#define LCD_PIN_RST  39   // [W][D][S]
#define LCD_PIN_BL   46   // [W][D][S] drives NMOS Q4, high = on
#define LCD_PANEL_W  172  // [W][D]
#define LCD_PANEL_H  320
#define LCD_MEM_W    240  // ST7789 RAM is 240x320
#define LCD_MEM_H    320
#define LCD_OFFSET_X 34   // [D] Display_ST7789.h: Offset_X 34
#define LCD_OFFSET_Y 0    // [D] Offset_Y 0
#define LCD_INVERT   true // [D] sends INVON (0x21) at init
// UNCONFIRMED: the demo runs SPI at 80 MHz. Start at 40 MHz; raise to 80 MHz after testing.
#define LCD_SPI_HZ   40000000
// UNCONFIRMED: colour order. The demo's MADCTL implies RGB. If red/blue look swapped, set to true.
#define LCD_BGR      false
#define LCD_BL_PWM_HZ 1000 // [D] Frequency 1000
// The LCD has no TE (tearing-effect) pin connected [S], so frames can't be synced to refresh.

// ---------------- BOOT button ----------------
#define BUTTON_PIN 0      // [D] Button_Driver.h BOOT_KEY_PIN 0; [S] 10k pull-up, active low

// ---------------- Battery ----------------
#define BAT_ADC_PIN 1     // [D] BAT_Driver.h; [S] BAT_ADC on IO1
#define BAT_DIVIDER 3.0f  // [S] R1 200k / R4 100k (1%) -> Vbat / 3
// UNCONFIRMED: demo correction factor (it divides by 0.992857). Calibrate against a multimeter.
#define BAT_CORRECTION 0.992857f
// The charger's STAT pin only drives an LED [S]: firmware can't tell charging or USB power apart.
// Low-battery shutdown stays OFF until the reading is calibrated on the real cell.
#define LOW_BATTERY_SHUTDOWN 0
#define LOW_BATTERY_MV 3350

// ---------------- Other peripherals (not used) ----------------
#define RGB_LED_PIN 38    // [W][S] WS2812B; switched off at boot
#define IMU_SDA 48        // [D][S] QMI8658
#define IMU_SCL 47
#define IMU_ADDR 0x6B     // UNCONFIRMED: demo lists 0x6B (L) and 0x6A (H). Unused by this firmware.

// ---------------- Behaviour ----------------
#define FW_VERSION_MAJOR 1
#define FW_VERSION_MINOR 0
#define FW_VERSION_PATCH 0
#define DEVICE_NAME "Hairclip"

#define DEFAULT_BRIGHTNESS 40     // percent
#define MAX_BRIGHTNESS 80         // percent; caps power draw and heat
#define MIN_BRIGHTNESS 5

#define BLE_WINDOW_MS (3UL * 60UL * 1000UL)   // Bluetooth on after boot / double press
#define PAIRING_WINDOW_MS (3UL * 60UL * 1000UL)
#define AUTH_TIMEOUT_MS 10000UL               // drop links that don't authenticate
#define UPLOAD_IDLE_MS 15000UL

#define HOLD_PAIR_MS 5000UL
#define HOLD_ERASE_MS 15000UL
#define DOUBLE_PRESS_MS 350UL
#define DEBOUNCE_MS 30UL

// Light sleep between frames when Bluetooth is off. Breaks USB serial while asleep, so
// it is skipped whenever USB is connected (power.cpp).
// UNCONFIRMED on hardware: light sleep between frames (battery only, Bluetooth off, no USB host).
// If the screen flickers or the button feels unresponsive on battery, set to 0.
#define POWER_LIGHT_SLEEP 1
// UNCONFIRMED: when to treat the battery reading as "on USB" (no battery, or charging).
#define USB_POWER_MV 4180  // measured 4196-4206 mV on USB with no battery (2026-12-29); recheck with a battery

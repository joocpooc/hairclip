// The button is sampled every 5 ms by an esp_timer, independent of the main loop: decoding a
// full-screen frame can take long enough to miss a quick tap. Gestures go through a small queue.
#include "buttons.h"
#include <Arduino.h>
#include <esp_timer.h>
#include <freertos/queue.h>
#include "config.h"

namespace {
volatile bool stable_ = false;  // debounced state (true = pressed)
volatile bool raw_ = false;
uint32_t rawSince_ = 0;
volatile uint32_t downAt_ = 0;
volatile bool eraseFired_ = false;
volatile uint32_t pendingClickAt_ = 0;  // first click waiting for a possible second
constexpr uint32_t CLICK_MAX_MS = 600;
constexpr uint64_t SAMPLE_US = 5000;
QueueHandle_t events_ = nullptr;
esp_timer_handle_t timer_ = nullptr;

using buttons::Event;

Event sample(uint32_t now) {
  const bool r = digitalRead(BUTTON_PIN) == LOW;
  if (r != raw_) { raw_ = r; rawSince_ = now; }
  if (r != stable_ && now - rawSince_ >= DEBOUNCE_MS) {
    stable_ = r;
    if (stable_) {
      downAt_ = now;
    } else {
      const uint32_t held = now - downAt_;
      const bool ignored = eraseFired_;
      eraseFired_ = false;
      if (ignored) return buttons::NONE;
      if (held >= CLICK_MAX_MS) pendingClickAt_ = 0;  // a long press is never part of a double press
      if (held >= HOLD_PAIR_MS) return buttons::HOLD_PAIR;
      if (held < CLICK_MAX_MS) {
        if (pendingClickAt_ && now - pendingClickAt_ <= DOUBLE_PRESS_MS + CLICK_MAX_MS) { pendingClickAt_ = 0; return buttons::DOUBLE; }
        pendingClickAt_ = now;
      }
    }
  }
  if (stable_ && !eraseFired_ && now - downAt_ >= HOLD_ERASE_MS) { eraseFired_ = true; pendingClickAt_ = 0; return buttons::HOLD_ERASE; }
  if (pendingClickAt_ && !stable_ && now - pendingClickAt_ > DOUBLE_PRESS_MS) { pendingClickAt_ = 0; return buttons::CLICK; }
  return buttons::NONE;
}

void onTimer(void*) {
  const Event e = sample(millis());
  if (e != buttons::NONE) xQueueSend(events_, &e, 0);
}
}  // namespace

namespace buttons {

void begin() {
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  stable_ = raw_ = digitalRead(BUTTON_PIN) == LOW;
  // Held through boot (e.g. waking from sleep): ignore until released.
  eraseFired_ = stable_;
  events_ = xQueueCreate(8, sizeof(Event));
  esp_timer_create_args_t a = {};
  a.callback = onTimer;
  a.name = "button";
  esp_timer_create(&a, &timer_);
  esp_timer_start_periodic(timer_, SAMPLE_US);
}

bool isDown() { return stable_; }

bool busy() { return stable_ || raw_ != stable_ || pendingClickAt_ != 0; }

uint32_t heldMs(uint32_t now) { return stable_ && !eraseFired_ ? now - downAt_ : 0; }

Event poll(uint32_t) {
  Event e = NONE;
  if (events_) xQueueReceive(events_, &e, 0);
  return e;
}

}  // namespace buttons

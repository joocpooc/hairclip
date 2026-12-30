#include "app.h"
#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include "battery.h"
#include "ble.h"
#include "buttons.h"
#include "config.h"
#include "display.h"
#include "hcl_core.h"
#include "player.h"
#include "power.h"
#include "settings.h"
#include "storage.h"
#include "ui.h"

using namespace hcl;

namespace {

struct Msg {
  uint8_t kind;
  uint16_t len;
  uint8_t data[MAX_CONTROL_LEN + 2];
};
QueueHandle_t queue_ = nullptr;

// Upload state
bool uploading_ = false;
uint32_t upId_ = 0, upSize_ = 0, upCrc_ = 0, upLastData_ = 0, upStart_ = 0;
int upPct_ = -1;
UploadReceiver rx_;

uint32_t rotateAt_ = 0;
uint32_t lastActivity_ = 0;
uint32_t nextDraw_ = 0;
bool redraw_ = true;

// ---------- replies ----------
void reply(const uint8_t* b, size_t n) { ble::send(b, n); }
void replySimple(uint8_t type, uint8_t req) { const uint8_t b[2] = {type, req}; reply(b, 2); }
void replyError(uint8_t req, uint8_t code, uint8_t detail = 0) { const uint8_t b[4] = {st::ERROR, req, code, detail}; reply(b, 4); }

void replyInfo(uint8_t req) {
  uint8_t b[25];
  b[0] = st::INFO; b[1] = req;
  b[2] = PROTO_VERSION; b[3] = FW_VERSION_MAJOR; b[4] = FW_VERSION_MINOR; b[5] = FW_VERSION_PATCH;
  wr16(b + 6, ble::mtu());
  b[8] = ble::pairingOpen() ? 1 : 0;
  wr32(b + 9, storage::totalBytes());
  wr32(b + 13, storage::freeBytes());
  wr16(b + 17, battery::readMv());
  wr16(b + 19, (uint16_t)storage::count());
  wr32(b + 21, player::current());
  reply(b, sizeof b);
}

void replySettings(uint8_t req) {
  const DeviceSettings& s = settings::get();
  uint8_t b[7] = {st::SETTINGS, req, s.brightness, (uint8_t)s.landscape, (uint8_t)s.flip, 0, 0};
  wr16(b + 5, s.sleepMin);
  reply(b, sizeof b);
}

void sendShowing() {
  uint8_t b[6] = {st::SHOWING, 0};
  wr32(b + 2, player::current());
  reply(b, sizeof b);
}

// ---------- items ----------
size_t playOrder(uint32_t* out, size_t max) {
  static uint32_t all[storage::MAX_ITEMS];
  const size_t n = storage::list(all, nullptr, storage::MAX_ITEMS);
  const Playlist& pl = settings::playlist();
  size_t k = 0;
  for (uint8_t i = 0; i < pl.count && k < max; i++)
    for (size_t j = 0; j < n; j++)
      if (all[j] == pl.ids[i]) { out[k++] = pl.ids[i]; break; }
  if (k) return k;
  for (size_t j = 0; j < n && j < max; j++) out[j] = all[j];
  return n < max ? n : max;
}

void scheduleRotate() {
  const Playlist& pl = settings::playlist();
  static uint32_t tmp[storage::MAX_ITEMS];
  rotateAt_ = (pl.durationS > 0 && playOrder(tmp, storage::MAX_ITEMS) >= 2) ? millis() + pl.durationS * 1000UL : 0;
}

void abortUpload(bool notify, uint8_t code) {
  if (!uploading_) return;
  Serial.printf("upload: aborted at %lu/%lu bytes (error %u)\n", (unsigned long)rx_.received(), (unsigned long)upSize_, code);
  uploading_ = false;
  storage::uploadAbort();
  ui::setProgress(-1);
  if (notify) replyError(0, code);
  redraw_ = true;
}

// ---------- protocol ----------
void handleControl(const uint8_t* b, size_t n) {
  if (n < 2) return;
  const uint8_t opc = b[0], req = b[1];
  const uint8_t* p = b + 2;
  const size_t pl = n - 2;
  switch (opc) {
    case op::HELLO:
      return replyInfo(req);

    case op::BEGIN_UPLOAD: {
      if (pl != 12) return replyError(req, err::BAD_REQUEST);
      const uint32_t id = rd32(p), size = rd32(p + 4), crc = rd32(p + 8);
      if (id == 0 || id == 0xFFFFFFFFu || size < HEADER_SIZE) return replyError(req, err::BAD_REQUEST);
      if (size > MAX_FILE_BYTES) return replyError(req, err::TOO_LARGE);
      if (storage::count() >= storage::MAX_ITEMS && !storage::exists(id)) return replyError(req, err::NO_SPACE);
      const uint32_t reclaim = storage::exists(id) ? storage::sizeOf(id) : 0;
      if ((uint64_t)size + 2 * 4096 > (uint64_t)storage::freeBytes() + reclaim) return replyError(req, err::NO_SPACE);
      abortUpload(false, 0);
      if (!storage::uploadBegin(size)) return replyError(req, err::IO);
      const uint16_t maxPayload = (uint16_t)min<int>(ble::mtu() - 3 - 2, 510);
      rx_.begin(size, maxPayload, 4);
      uploading_ = true;
      upId_ = id; upSize_ = size; upCrc_ = crc; upLastData_ = upStart_ = millis();
      Serial.printf("upload: %08lx, %lu bytes, %u-byte chunks\n", (unsigned long)id, (unsigned long)size, maxPayload);
      upPct_ = 0;
      ui::setProgress(0);
      redraw_ = true;
      uint8_t r[6] = {st::UPLOAD_READY, req, 0, 0, 8, 4};
      wr16(r + 2, maxPayload);
      return reply(r, sizeof r);
    }

    case op::END_UPLOAD: {
      if (!uploading_ || !rx_.complete()) { abortUpload(false, 0); return replyError(req, err::NO_UPLOAD); }
      uploading_ = false;
      ui::setProgress(-1);
      ui::fullScreen("Checking...");
      player::release();  // free PSRAM for verification
      uint8_t detail = 0;
      const uint8_t r = storage::uploadCommit(upId_, upSize_, upCrc_, &detail);
      Serial.printf("upload: %s in %lu ms (code %u, detail %u)\n", r ? "rejected" : "saved", (unsigned long)(millis() - upStart_), r, detail);
      if (r) { replyError(req, r, detail); app::showItem(settings::currentId()); return; }
      replySimple(st::OK, req);
      app::showItem(upId_);
      return;
    }

    case op::CANCEL:
      abortUpload(false, 0);
      return replySimple(st::OK, req);

    case op::LIST: {
      if (pl != 2) return replyError(req, err::BAD_REQUEST);
      const uint16_t start = rd16(p);
      static uint32_t ids[storage::MAX_ITEMS], sizes[storage::MAX_ITEMS];
      const size_t total = storage::list(ids, sizes, storage::MAX_ITEMS);
      static uint8_t r[7 + LIST_PAGE * 8];
      r[0] = st::LIST; r[1] = req;
      wr16(r + 2, (uint16_t)total);
      wr16(r + 4, start);
      uint8_t cnt = 0;
      for (size_t i = start; i < total && cnt < LIST_PAGE; i++, cnt++) {
        wr32(r + 7 + cnt * 8, ids[i]);
        wr32(r + 11 + cnt * 8, sizes[i]);
      }
      r[6] = cnt;
      return reply(r, 7 + cnt * 8);
    }

    case op::DELETE_: {
      if (pl != 4) return replyError(req, err::BAD_REQUEST);
      const uint32_t id = rd32(p);
      if (!storage::remove(id)) return replyError(req, err::NOT_FOUND);
      Playlist& plist = settings::playlist();
      uint8_t w = 0;
      for (uint8_t i = 0; i < plist.count; i++) if (plist.ids[i] != id) plist.ids[w++] = plist.ids[i];
      if (w != plist.count) { plist.count = w; settings::savePlaylist(); }
      replySimple(st::OK, req);
      if (player::current() == id) app::next();
      scheduleRotate();
      return;
    }

    case op::SHOW: {
      if (pl != 4) return replyError(req, err::BAD_REQUEST);
      const uint32_t id = rd32(p);
      if (!storage::exists(id)) return replyError(req, err::NOT_FOUND);
      replySimple(st::OK, req);
      app::showItem(id);
      return;
    }

    case op::SET_PLAYLIST: {
      if (pl < 4) return replyError(req, err::BAD_REQUEST);
      const uint8_t count = p[3];
      if (count > MAX_PLAYLIST || pl != 4 + (size_t)count * 4) return replyError(req, err::BAD_REQUEST);
      Playlist& plist = settings::playlist();
      plist.durationS = rd16(p);
      plist.shuffle = p[2] == 1;
      plist.count = count;
      for (uint8_t i = 0; i < count; i++) plist.ids[i] = rd32(p + 4 + i * 4);
      settings::savePlaylist();
      scheduleRotate();
      return replySimple(st::OK, req);
    }

    case op::GET_SETTINGS:
      return replySettings(req);

    case op::SET_SETTINGS: {
      if (pl != 5) return replyError(req, err::BAD_REQUEST);
      const uint16_t sleepMin = rd16(p + 3);
      if (p[1] > 1 || p[2] > 1 || sleepMin > 720) return replyError(req, err::BAD_REQUEST);
      DeviceSettings& s = settings::get();
      s.brightness = (uint8_t)constrain(p[0], MIN_BRIGHTNESS, MAX_BRIGHTNESS);
      s.landscape = p[1] == 1;
      s.flip = p[2] == 1;
      s.sleepMin = sleepMin;
      settings::save();
      app::applySettings();
      return replySettings(req);
    }

    case op::SLEEP:
      replySimple(st::OK, req);
      power::requestDeepSleep(400);
      return;

    default:
      return replyError(req, err::UNSUPPORTED);
  }
}

void handleData(const uint8_t* b, size_t n) {
  if (!uploading_) return;
  upLastData_ = millis();
  const RxResult r = rx_.onChunk(b, n);
  if (r.kind == RX_APPEND) {
    if (!storage::uploadAppend(r.payload, r.payloadLen)) { abortUpload(true, err::IO); return; }
    const int pct = (int)((uint64_t)rx_.received() * 100 / upSize_);
    if (pct != upPct_) { upPct_ = pct; ui::setProgress(pct); }
  } else if (r.kind == RX_ERROR) {
    abortUpload(true, r.errorCode);
    return;
  }
  if (r.hasReply) reply(r.reply, 4);
}

void handleButton(buttons::Event e) {
  static const char* const NAMES[] = {"none", "click", "double", "hold-pair", "hold-erase"};
  if (e <= buttons::HOLD_ERASE) Serial.printf("button: %s\n", NAMES[e]);
  switch (e) {
    case buttons::CLICK: app::next(); break;
    case buttons::DOUBLE:
      ble::enable(BLE_WINDOW_MS);
      ui::message("Bluetooth on", "for 3 minutes", 2500);
      break;
    case buttons::HOLD_PAIR:
      ble::openPairing();
      ui::message("Pairing mode", "Connect from the app", 4000);
      break;
    case buttons::HOLD_ERASE: app::factoryReset(); break;
    default: break;
  }
  redraw_ = true;
}

}  // namespace

namespace app {

bool enqueue(MsgKind kind, const uint8_t* data, size_t len) {
  if (!queue_ || len > MAX_CONTROL_LEN + 2) return false;
  static Msg m;  // only the BLE host task calls this
  m.kind = kind;
  m.len = (uint16_t)len;
  if (len) memcpy(m.data, data, len);
  return xQueueSend(queue_, &m, 0) == pdTRUE;
}

void showItem(uint32_t id) {
  if (id && player::show(id)) settings::setCurrentId(id);
  else {
    // Missing or unreadable: fall back to the first item, else the default animation.
    static uint32_t order[storage::MAX_ITEMS];
    const size_t n = playOrder(order, storage::MAX_ITEMS);
    bool ok = false;
    for (size_t i = 0; i < n && !ok; i++) if (order[i] != id) ok = player::show(order[i]);
    settings::setCurrentId(ok ? player::current() : 0);
    if (!ok) player::showDefault();
  }
  scheduleRotate();
  redraw_ = true;
  sendShowing();
}

void next(bool random) {
  static uint32_t order[storage::MAX_ITEMS];
  const size_t n = playOrder(order, storage::MAX_ITEMS);
  if (!n) return;
  size_t idx = 0;
  for (size_t i = 0; i < n; i++) if (order[i] == player::current()) { idx = i; break; }
  if (random && n > 1) {
    size_t r;
    do r = esp_random() % n; while (r == idx);
    idx = r;
  } else idx = (idx + 1) % n;
  showItem(order[idx]);
}

void applySettings() {
  const DeviceSettings& s = settings::get();
  display::setOrientation(s.landscape, s.flip);
  display::setBrightness(s.brightness);
  player::relayout();
  redraw_ = true;
}

void noteActivity() { lastActivity_ = millis(); }

void factoryReset() {
  ui::fullScreen("Erasing...", "Please wait");
  ble::eraseBonds();
  storage::eraseAll();
  settings::eraseAll();
  ui::fullScreen("Erased", "Restarting");
  delay(800);
  ESP.restart();
}

void begin() {
  queue_ = xQueueCreate(16, sizeof(Msg));
  lastActivity_ = millis();
  applySettings();
  showItem(settings::currentId());
}

void loop() {
  const uint32_t now = millis();

  // 1. Messages from the BLE task.
  static Msg m;
  for (int i = 0; i < 16 && xQueueReceive(queue_, &m, 0) == pdTRUE; i++) {
    noteActivity();
    switch (m.kind) {
      case MSG_CONTROL: handleControl(m.data, m.len); break;
      case MSG_DATA: handleData(m.data, m.len); break;
      case MSG_LINK_DOWN: abortUpload(false, 0); break;
      default: break;
    }
  }
  // Fresh millis() and signed math: messages handled above stamp times later than `now`.
  if (uploading_ && (int32_t)(millis() - upLastData_) > (int32_t)UPLOAD_IDLE_MS) abortUpload(true, err::TIMEOUT);

  // 2. Button.
  const buttons::Event e = buttons::poll(now);
  if (e != buttons::NONE) { noteActivity(); handleButton(e); }
  const uint32_t held = buttons::heldMs(now);
  ui::setHold(held);
  if (held >= HOLD_PAIR_MS) redraw_ = true;

  // 3. Playlist rotation.
  if (rotateAt_ && (int32_t)(now - rotateAt_) >= 0 && !uploading_) next(settings::playlist().shuffle);

  // 4. Bluetooth timers.
  ble::tick(now);

  // 5. Sleep timer (time since the last button press or app command).
  const uint16_t sleepMin = settings::get().sleepMin;
  if (sleepMin && !uploading_ && (int32_t)(millis() - lastActivity_) >= (int32_t)(sleepMin * 60000UL)) power::requestDeepSleep(0);
  power::tick(now);

  // 6. Draw.
  if (redraw_ || (int32_t)(now - nextDraw_) >= 0) {
    const uint32_t wait = player::tick(now, redraw_);
    redraw_ = false;
    nextDraw_ = now + wait;
  }

  // 7. Rest until the next deadline (light sleep when Bluetooth is off; see power.cpp).
  uint32_t until = nextDraw_ - millis();
  if ((int32_t)until < 0) until = 0;
  if (rotateAt_) { const int32_t r = (int32_t)(rotateAt_ - millis()); if (r >= 0 && (uint32_t)r < until) until = r; }
  if (uploading_ || uxQueueMessagesWaiting(queue_)) until = 0;
  else if (ui::active(millis()) && until > 50) until = 50;
  power::idle(until);
}

}  // namespace app

// Bluetooth LE link (NimBLE). Security policy (PLAN.md §6, PROTOCOL.md):
//  - LE Secure Connections, bonding, MITM; the clip is DisplayOnly and shows a random 6-digit passkey.
//  - Every characteristic needs an encrypted + authenticated link (enforced by the stack).
//  - A NEW phone may pair only during the pairing window (first setup, or after holding BOOT 5 s).
//    Outside it, a pairing attempt gets an undisplayed random passkey, is disconnected, and any
//    bond it might have produced is deleted. Links that do not authenticate in time are dropped.
//  - The radio is fully off (stack de-initialised) outside the Bluetooth window.
// NimBLE callbacks run in the host task: they only set flags or enqueue to app; tick() acts.
#include "ble.h"
#include <Arduino.h>
#include <NimBLEDevice.h>
#include <atomic>
#include "app.h"
#include "config.h"
#include "hcl_core.h"
#include "ui.h"

// NimBLE host internal (ble_gatt_priv.h): permissions of every auto-created CCCD descriptor.
extern "C" void ble_gatts_set_clt_cfg_perm_flags(uint8_t flags);

namespace {

const char* SVC_UUID = "6a1c0001-5e1f-4c1b-9d4a-8f7d2c3b0001";
const char* CTL_UUID = "6a1c0002-5e1f-4c1b-9d4a-8f7d2c3b0001";
const char* DAT_UUID = "6a1c0003-5e1f-4c1b-9d4a-8f7d2c3b0001";
const char* STA_UUID = "6a1c0004-5e1f-4c1b-9d4a-8f7d2c3b0001";

constexpr uint16_t NO_CONN = 0xFFFF;
constexpr uint32_t PAIRING_AUTH_TIMEOUT_MS = 90000;  // time to type the code on the phone
constexpr uint32_t AFTER_DISCONNECT_MS = 60000;      // stay reachable briefly after a disconnect

bool running_ = false;
bool noBonds_ = false;
uint32_t onUntil_ = 0;    // millis; Bluetooth window end
uint32_t pairUntil_ = 0;  // millis; pairing window end (0 = closed)
uint32_t connectedAt_ = 0;

NimBLEServer* server_ = nullptr;
NimBLECharacteristic* status_ = nullptr;

// Shared with the NimBLE host task.
std::atomic<uint16_t> conn_{NO_CONN};
std::atomic<bool> ready_{false};
std::atomic<bool> pairingNow_{false};   // a new pairing is in progress
std::atomic<bool> rogue_{false};        // pairing attempted while the window was closed
std::atomic<bool> pairingOpenFlag_{false};
std::atomic<uint32_t> passkeyShow_{0};  // passkey + 1 to show; 0 = nothing pending
std::atomic<bool> passkeyClear_{false};
std::atomic<bool> connectedEvt_{false}, disconnectedEvt_{false}, pairedEvt_{false};
std::atomic<uint16_t> mtuEvt_{0};
NimBLEAddress newPeer_;  // identity of a phone that just paired; written before pairedEvt_ is set

bool timeLeft(uint32_t until, uint32_t now) { return until && (int32_t)(until - now) > 0; }

class ServerCb : public NimBLEServerCallbacks {
  void onConnect(NimBLEServer* s, NimBLEConnInfo& ci) override {
    if (conn_.load() != NO_CONN) { s->disconnect(ci); return; }  // one phone at a time
    conn_ = ci.getConnHandle();
    ready_ = false;
    rogue_ = false;
    pairingNow_ = false;
    connectedEvt_ = true;
    // No startSecurity() here: the phone starts pairing (or re-encrypts with its bond) on its first
    // protected read. Asking from both sides at once made Android drop the link mid-pairing.
  }

  void onMTUChange(uint16_t mtu, NimBLEConnInfo&) override { mtuEvt_ = mtu; }

  void onDisconnect(NimBLEServer*, NimBLEConnInfo& ci, int) override {
    if (ci.getConnHandle() != conn_.load()) return;
    const bool wasReady = ready_.exchange(false);
    conn_ = NO_CONN;
    pairingNow_ = false;
    passkeyClear_ = true;
    disconnectedEvt_ = true;
    if (wasReady) app::enqueue(app::MSG_LINK_DOWN, nullptr, 0);
  }

  uint32_t onPassKeyDisplay() override {
    // Called only for a NEW pairing (bonded phones re-encrypt without it).
    const uint32_t pk = esp_random() % 1000000;
    pairingNow_ = true;
    if (pairingOpenFlag_.load()) passkeyShow_ = pk + 1;
    else rogue_ = true;  // never shown: the attempt cannot succeed, and tick() drops it
    return pk;
  }

  void onAuthenticationComplete(NimBLEConnInfo& ci) override {
    passkeyClear_ = true;
    const bool good = ci.isEncrypted() && ci.isAuthenticated() && ci.isBonded() && ci.getSecKeySize() >= 16;
    if (!good || rogue_.load()) {
      if (ci.isBonded() && rogue_.load()) NimBLEDevice::deleteBond(ci.getIdAddress());
      rogue_ = true;  // tick() disconnects
      return;
    }
    if (pairingNow_.exchange(false)) {
      newPeer_ = ci.getIdAddress();
      pairedEvt_ = true;
    }
    ready_ = true;
    app::enqueue(app::MSG_LINK_UP, nullptr, 0);
  }
};

class WriteCb : public NimBLECharacteristicCallbacks {
 public:
  explicit WriteCb(app::MsgKind k) : kind_(k) {}
  void onWrite(NimBLECharacteristic* c, NimBLEConnInfo& ci) override {
    // The stack already refuses unauthenticated writes; this is a second gate.
    if (!ready_.load() || ci.getConnHandle() != conn_.load() || !ci.isAuthenticated()) return;
    const NimBLEAttValue& v = c->getValue();
    app::enqueue(kind_, v.data(), v.size());
  }

 private:
  app::MsgKind kind_;
};

// Static: the stack is torn down and rebuilt for every Bluetooth window.
ServerCb serverCb_;
WriteCb controlCb_(app::MSG_CONTROL);
WriteCb dataCb_(app::MSG_DATA);

void startStack() {
  if (running_) return;
  NimBLEDevice::init(DEVICE_NAME);
  NimBLEDevice::setSecurityAuth(true, true, true);  // bonding, MITM, Secure Connections
  NimBLEDevice::setSecurityIOCap(BLE_HS_IO_DISPLAY_ONLY);
  NimBLEDevice::setSecurityInitKey(BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID);
  NimBLEDevice::setSecurityRespKey(BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID);
  NimBLEDevice::setMTU(517);
  noBonds_ = NimBLEDevice::getNumBonds() == 0;

  // Subscribing to notifications also requires an encrypted, authenticated link.
  ble_gatts_set_clt_cfg_perm_flags(BLE_ATT_F_READ | BLE_ATT_F_WRITE | BLE_ATT_F_READ_ENC | BLE_ATT_F_READ_AUTHEN |
                                   BLE_ATT_F_WRITE_ENC | BLE_ATT_F_WRITE_AUTHEN);
  server_ = NimBLEDevice::createServer();
  server_->setCallbacks(&serverCb_, false);
  server_->advertiseOnDisconnect(false);  // tick() decides
  NimBLEService* svc = server_->createService(SVC_UUID);
  const uint32_t secW = NIMBLE_PROPERTY::WRITE_ENC | NIMBLE_PROPERTY::WRITE_AUTHEN;
  const uint32_t secR = NIMBLE_PROPERTY::READ_ENC | NIMBLE_PROPERTY::READ_AUTHEN;
  NimBLECharacteristic* ctl = svc->createCharacteristic(CTL_UUID, NIMBLE_PROPERTY::WRITE | secW, hcl::MAX_CONTROL_LEN);
  NimBLECharacteristic* dat = svc->createCharacteristic(DAT_UUID, NIMBLE_PROPERTY::WRITE_NR | secW, hcl::MAX_CONTROL_LEN);
  status_ = svc->createCharacteristic(STA_UUID, NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY | secR, hcl::MAX_CONTROL_LEN);
  ctl->setCallbacks(&controlCb_);
  dat->setCallbacks(&dataCb_);
  server_->start();

  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  NimBLEAdvertisementData ad, sr;
  ad.setFlags(BLE_HS_ADV_F_DISC_GEN | BLE_HS_ADV_F_BREDR_UNSUP);
  ad.addServiceUUID(SVC_UUID);
  sr.setName(DEVICE_NAME);
  adv->setAdvertisementData(ad);
  adv->setScanResponseData(sr);
  adv->setMinInterval(160);  // 100 ms
  adv->setMaxInterval(320);  // 200 ms
  running_ = true;
}

void stopStack() {
  if (!running_) return;
  NimBLEDevice::deinit(true);
  server_ = nullptr;
  status_ = nullptr;
  conn_ = NO_CONN;
  ready_ = false;
  running_ = false;
  passkeyClear_ = true;
}

}  // namespace

namespace ble {

void begin() {
  // Learn whether this is first setup (no bonded phone yet) without leaving the radio on.
  startStack();
  stopStack();
}

void enable(uint32_t ms) {
  const uint32_t until = millis() + ms;
  if (!timeLeft(onUntil_, millis()) || (int32_t)(until - onUntil_) > 0) onUntil_ = until;
}

void openPairing() {
  pairUntil_ = millis() + PAIRING_WINDOW_MS;
  enable(PAIRING_WINDOW_MS);
}

bool pairingOpen() { return noBonds_ || timeLeft(pairUntil_, millis()); }
bool isOn() { return running_; }
bool isReady() { return ready_.load(); }

uint16_t mtu() {
  const uint16_t c = conn_.load();
  if (!running_ || c == NO_CONN) return 23;
  const uint16_t m = server_->getPeerMTU(c);
  return m < 23 ? 23 : m;
}

void send(const uint8_t* data, size_t len) {
  const uint16_t c = conn_.load();
  if (!running_ || !ready_.load() || c == NO_CONN || !status_ || len < 2) return;
  status_->setValue(data, len);  // readable copy (also used for MORE)
  if (len <= (size_t)(mtu() - 3)) {
    status_->notify(data, len, c);
  } else {
    const uint8_t more[2] = {hcl::st::MORE, data[1]};
    status_->notify(more, sizeof more, c);
  }
}

void disconnect() {
  const uint16_t c = conn_.load();
  if (running_ && c != NO_CONN) server_->disconnect(c);
}

void tick(uint32_t now) {
  pairingOpenFlag_ = pairingOpen();

  // Passkey overlay (UI is only touched from this task).
  const uint32_t pk = passkeyShow_.exchange(0);
  if (pk) { ui::showPasskey(pk - 1); Serial.println("ble: pairing code shown"); }
  if (passkeyClear_.exchange(false)) ui::clearPasskey();

  if (connectedEvt_.exchange(false)) { connectedAt_ = now; Serial.println("ble: connected"); }
  if (const uint16_t m = mtuEvt_.exchange(0)) Serial.printf("ble: mtu %u\n", m);
  static bool lastReady = false;
  if (ready_.load() != lastReady) {
    lastReady = !lastReady;
    if (lastReady) Serial.printf("ble: authenticated, mtu %u\n", mtu());
  }
  if (disconnectedEvt_.exchange(false)) {
    Serial.println("ble: disconnected");
    if (!timeLeft(onUntil_, now) || (int32_t)(onUntil_ - now) < (int32_t)AFTER_DISCONNECT_MS) onUntil_ = now + AFTER_DISCONNECT_MS;
  }
  if (pairedEvt_.exchange(false)) {
    // Always exactly one phone: forget every other bond.
    for (int i = NimBLEDevice::getNumBonds() - 1; i >= 0; i--) {
      const NimBLEAddress a = NimBLEDevice::getBondedAddress(i);
      if (!(a == newPeer_)) NimBLEDevice::deleteBond(a);
    }
    noBonds_ = false;
    pairUntil_ = 0;  // one phone per window
    ui::message("Paired!", nullptr, 2500);
    Serial.printf("ble: paired new phone, %d bond(s) kept\n", NimBLEDevice::getNumBonds());
  }

  const uint16_t c = conn_.load();
  if (running_ && c != NO_CONN) {
    if (rogue_.load()) { Serial.println("ble: rejected (not allowed to pair, or pairing failed)"); server_->disconnect(c); rogue_ = false; return; }
    const uint32_t limit = pairingNow_.load() ? PAIRING_AUTH_TIMEOUT_MS : AUTH_TIMEOUT_MS;
    if (!ready_.load() && now - connectedAt_ > limit) { Serial.println("ble: auth timeout"); server_->disconnect(c); }
    return;  // keep the radio on while connected
  }

  if (timeLeft(onUntil_, now)) {
    if (!running_) { startStack(); Serial.println("ble: radio on"); }
    NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
    if (!adv->isAdvertising()) adv->start();
  } else if (running_) {
    onUntil_ = 0;
    stopStack();
    Serial.println("ble: radio off");
  }
}

void eraseBonds() {
  const bool was = running_;
  startStack();
  NimBLEDevice::deleteAllBonds();
  noBonds_ = true;
  if (!was) stopStack();
}

void shutdown() {
  onUntil_ = 0;
  stopStack();
}

}  // namespace ble

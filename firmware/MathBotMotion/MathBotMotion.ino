#include <errno.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

// Logical axes J1, J2, J3 (wrist), Z (lift).
// Physical CNC Shield channels X, Y, A, Z, as tested on this MathBot.
constexpr byte STEP[4] = {2, 3, 12, 4};
constexpr byte DIR[4] = {5, 6, 13, 7};
constexpr byte ENABLE = 8;
constexpr byte SENSOR = A2;
constexpr byte MAGNET = A1;
constexpr byte CAPACITY = 12;
constexpr uint16_t STEP_RATE_MAX = 1000;
constexpr uint32_t WATCHDOG_MS = 850;
constexpr int32_t COUNTER_MAX = 500000;

struct Block {
  int32_t target[4];
  uint16_t ms;
  uint16_t sequence;
  bool last;
};

Block queue[CAPACITY];
Block active;
byte head = 0, size = 0, configured = 0;
bool moving = false, loaded = false, armed = false, energized = false, referenced = false;
byte fault = 0;
uint16_t done = 0, queued = 0;
int32_t pos[4] = {}, low[4], high[4], endPos[4] = {};
uint16_t maxRate[4];
uint32_t delta[4], errors[4], steps, stepIndex, started, nextPulse, pulsePeriod, duration;
int8_t sign[4];
uint32_t lastHeartbeat = 0, lastStatus = 0, magnetUntil = 0, magnetReady = 0;
uint16_t magnetMax = 0, magnetCooldown = 0;
int sensorActive = -1, magnetActive = -1, sensorRaw = -1, sensorStable = -1;
uint32_t sensorSince = 0;
bool magnetOn = false, lineOverflow = false, finalQueued = false, heardHeartbeat = false;
char incoming[122];
byte incomingLength = 0;

bool elapsed(uint32_t now, uint32_t deadline) {
  return static_cast<int32_t>(now - deadline) >= 0;
}

void outputMagnetOff(uint32_t now) {
  if (!magnetOn) return;
  digitalWrite(MAGNET, !magnetActive);
  magnetOn = false;
  magnetReady = now + magnetCooldown;
}

void clearRun() {
  head = size = 0;
  loaded = moving = finalQueued = false;
  done = queued = 0;
  memcpy(endPos, pos, sizeof(pos));
}

void halt(byte code) {
  clearRun();
  armed = referenced = false;
  configured = 0;
  fault = code;
  // Keep EN in its current state. The vertical carriage can fall without power.
  // An operator isolates power only after securing Z. Magnet remains time-limited.
}

void serviceMotion() {
  if (!moving) return;
  const uint32_t now = micros();
  if (!loaded) {
    if (!size) {
      halt(2);   // Streaming underflow. Never silently skip a queued target.
      return;
    }
    active = queue[head];
    head = (head + 1) % CAPACITY;
    --size;
    steps = stepIndex = 0;
    for (byte axis = 0; axis < 4; ++axis) {
      const int32_t difference = active.target[axis] - pos[axis];
      delta[axis] = labs(difference);
      if (steps < delta[axis]) steps = delta[axis];
      sign[axis] = difference < 0 ? -1 : 1;
      if (difference) digitalWrite(DIR[axis], sign[axis] > 0);
      errors[axis] = 0;
    }
    duration = static_cast<uint32_t>(active.ms) * 1000UL;
    pulsePeriod = steps ? duration / steps : duration;
    started = micros();
    nextPulse = started + pulsePeriod;
    loaded = true;
    return;
  }
  if (stepIndex < steps && elapsed(now, nextPulse)) {
    byte mask = 0;
    for (byte axis = 0; axis < 4; ++axis) {
      errors[axis] += delta[axis];
      if (errors[axis] >= steps) {
        errors[axis] -= steps;
        digitalWrite(STEP[axis], HIGH);
        mask |= 1 << axis;
        pos[axis] += sign[axis];
      }
    }
    delayMicroseconds(4);
    for (byte axis = 0; axis < 4; ++axis)
      if (mask & (1 << axis)) digitalWrite(STEP[axis], LOW);
    ++stepIndex;
    // Do not emit catch-up bursts if the host or telemetry delays a loop.
    nextPulse += pulsePeriod;
    if (elapsed(micros() + 20, nextPulse)) nextPulse = micros() + pulsePeriod;
  }
  if (stepIndex == steps && elapsed(now, started + duration)) {
    done = active.sequence;
    loaded = false;
    if (active.last) moving = false;
  }
}

bool addBlock(const Block &block) {
  if (size == CAPACITY || finalQueued || block.sequence != queued + 1 || block.ms < 10 || block.ms > 3000)
    return false;
  for (byte axis = 0; axis < 4; ++axis) {
    const int32_t p = block.target[axis];
    if (p < low[axis] || p > high[axis] ||
        labs(p - endPos[axis]) * 1000UL > static_cast<uint32_t>(maxRate[axis]) * block.ms) return false;
  }
  queue[(head + size) % CAPACITY] = block;
  memcpy(endPos, block.target, sizeof(endPos));
  ++size;
  queued = block.sequence;
  finalQueued = block.last;
  return true;
}

bool execute(char op, const int32_t *a, byte n) {
  const uint32_t now = millis();
  switch (op) {
    case 'X':
      if (n) return false;
      halt(3);
      return true;
    case 'D':
      if (n || moving || magnetOn) return false;
      halt(0);
      digitalWrite(ENABLE, HIGH);
      energized = false;
      return true;
    case 'A':
      if (n || moving || magnetOn || !heardHeartbeat || now - lastHeartbeat > WATCHDOG_MS) return false;
      clearRun();
      referenced = false;
      configured = 0;
      fault = 0;
      armed = energized = true;
      digitalWrite(ENABLE, LOW);
      return true;
    case 'I':
      // Optional, verified polarity (disabled = -1). Never enable either on startup.
      if (n != 4 || moving || armed || magnetOn || a[0] < -1 || a[0] > 1 ||
          a[1] < -1 || a[1] > 1 || a[2] < 0 || a[2] > 30000 || a[3] < 0 || a[3] > 60000) return false;
      sensorActive = a[0];
      sensorRaw = sensorStable = -1;
      if (a[1] >= 0) {
        digitalWrite(MAGNET, !a[1]);
        pinMode(MAGNET, OUTPUT);
      } else {
        pinMode(MAGNET, INPUT);
        digitalWrite(MAGNET, LOW);
      }
      magnetActive = a[1];
      magnetMax = a[2];
      magnetCooldown = a[3];
      return true;
    case 'M':
      if (n != 1 || magnetActive < 0) return false;
      if (a[0] == 0) {
        if (moving) return false;
        outputMagnetOff(now);
        return true;
      }
      if (!armed || !referenced || moving || magnetOn || !elapsed(now, magnetReady) ||
          a[0] < 100 || a[0] > magnetMax) return false;
      digitalWrite(MAGNET, magnetActive);
      magnetOn = true;
      magnetUntil = now + a[0];
      return true;
  }

  if (!armed || fault) return false;
  switch (op) {
    case 'J': {
      // One supervised sign/scale test, at the same approximate rate as the bench sketch.
      if (n != 2 || moving || size || magnetOn || a[0] < 0 || a[0] > 3 ||
          a[1] < -50 || a[1] > 50 || a[1] == 0) return false;
      clearRun();
      referenced = false;
      configured = 0;
      memset(pos, 0, sizeof(pos));
      Block probe = {};
      probe.target[a[0]] = a[1];
      probe.ms = labs(a[1]) * 20;
      probe.sequence = 1;
      probe.last = true;
      queue[0] = probe;
      size = queued = 1;
      moving = true;
      return true;
    }
    case 'L':
      if (n != 4 || moving || size || magnetOn || a[0] < 0 || a[0] > 3 ||
          a[1] < -COUNTER_MAX || a[2] > COUNTER_MAX || a[1] >= a[2] ||
          a[3] < 1 || a[3] > STEP_RATE_MAX) return false;
      low[a[0]] = a[1]; high[a[0]] = a[2]; maxRate[a[0]] = a[3];
      configured |= 1 << a[0];
      referenced = false;
      return true;
    case 'R':
      if (n != 4 || moving || size || magnetOn || configured != 15) return false;
      for (byte i = 0; i < 4; ++i) if (a[i] < low[i] || a[i] > high[i]) return false;
      memcpy(pos, a, sizeof(pos));
      clearRun();
      referenced = true;
      return true;
    case 'B':
      if (n || moving || !referenced) return false;
      clearRun();
      return true;
    case 'Q': {
      if (n != 7 || !referenced || a[0] < 1 || a[0] > 12000 ||
          a[1] < 10 || a[1] > 3000 || (a[2] != 0 && a[2] != 1)) return false;
      Block block = {{a[3], a[4], a[5], a[6]}, static_cast<uint16_t>(a[1]),
                     static_cast<uint16_t>(a[0]), a[2] != 0};
      return addBlock(block);
    }
    case 'G':
      if (n || !referenced || moving || !size) return false;
      moving = true;
      return true;
  }
  return false;
}

void receiveLine() {
  incoming[incomingLength] = 0;
  if (!lineOverflow && !strcmp(incoming, "K")) {
    lastHeartbeat = millis();
    heardHeartbeat = true;
    return;
  }
  if (lineOverflow) return;
  char *state;
  char *token = strtok_r(incoming, " ", &state);
  if (!token || token[0] != 'C') return;
  char *tail;
  const long id = strtol(token + 1, &tail, 10);
  if (*tail || id < 1 || id > 999999) return;
  token = strtok_r(nullptr, " ", &state);
  if (!token || token[1]) return;
  const char op = token[0];
  int32_t values[7];
  byte n = 0;
  while ((token = strtok_r(nullptr, " ", &state))) {
    if (n == 7) return;
    errno = 0;
    const long value = strtol(token, &tail, 10);
    if (tail == token || *tail || errno == ERANGE || value < INT32_MIN || value > INT32_MAX) return;
    values[n++] = value;
  }
  const bool ok = execute(op, values, n);
  Serial.print(ok ? F("OK ") : F("ERR "));
  Serial.println(id);
}

void setup() {
  digitalWrite(ENABLE, HIGH);
  pinMode(ENABLE, OUTPUT);
  for (byte i = 0; i < 4; ++i) {
    pinMode(STEP[i], OUTPUT);
    digitalWrite(STEP[i], LOW);
    pinMode(DIR[i], OUTPUT);
  }
  pinMode(SENSOR, INPUT);
  pinMode(MAGNET, INPUT);
  Serial.begin(115200);
}

void loop() {
  const uint32_t now = millis();
  if (armed && now - lastHeartbeat > WATCHDOG_MS) halt(1);
  if (magnetOn && elapsed(now, magnetUntil)) {
    if (moving) halt(4);
    outputMagnetOff(now);
  }
  serviceMotion();
  for (byte i = 0; i < 8 && Serial.available(); ++i) {
    const char ch = Serial.read();
    if (ch == '\r') continue;
    if (ch == '\n') {
      receiveLine();
      incomingLength = 0;
      lineOverflow = false;
    } else if (incomingLength < sizeof(incoming) - 1) {
      incoming[incomingLength++] = ch;
    } else {
      lineOverflow = true;
    }
  }
  if (sensorActive >= 0) {
    const int level = digitalRead(SENSOR);
    if (level != sensorRaw) {
      sensorRaw = level;
      sensorStable = -1;
      sensorSince = now;
    }
    if (now - sensorSince >= 120) sensorStable = level == sensorActive;
  }
  if (now - lastStatus >= 60) {
    char status[95];
    const int length = snprintf(status, sizeof(status), "MB1 %lu %u %u %u %u %u %u %ld %ld %ld %ld %d %d %d\n",
                                static_cast<unsigned long>(now), static_cast<unsigned>(armed),
                                static_cast<unsigned>(energized), static_cast<unsigned>(referenced),
                                static_cast<unsigned>(moving), static_cast<unsigned>(fault), static_cast<unsigned>(done),
                                static_cast<long>(pos[0]), static_cast<long>(pos[1]),
                                static_cast<long>(pos[2]), static_cast<long>(pos[3]), sensorRaw, sensorStable,
                                magnetActive < 0 ? -1 : (int)magnetOn);
    if (length > 0 && length < sizeof(status)) {
      // Most frames fit the serial TX ring. Skip busy iterations and keep driving steps.
      if (Serial.availableForWrite() >= min(length, 63)) {
        Serial.write(reinterpret_cast<const uint8_t *>(status), length);
        lastStatus = now;
      }
    }
  }
}

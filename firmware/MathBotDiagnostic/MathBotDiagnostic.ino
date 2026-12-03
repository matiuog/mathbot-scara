// Passive USB telemetry for commissioning. No actuator pin is configured or written.
// Enable the input only after confirming the optocoupler, pin and active level.
#ifndef MATHBOT_SENSOR_CONFIGURED
#define MATHBOT_SENSOR_CONFIGURED 0
#endif

#if MATHBOT_SENSOR_CONFIGURED
static_assert(MATHBOT_SENSOR_PIN >= 2 && MATHBOT_SENSOR_PIN <= A5, "Choose the verified digital input.");
static_assert(MATHBOT_SENSOR_ACTIVE == LOW || MATHBOT_SENSOR_ACTIVE == HIGH, "Confirm active level.");
#endif

constexpr unsigned long SampleMs = 10;
constexpr unsigned long ConfirmMs = 120;
constexpr unsigned long TelemetryMs = 200;

unsigned long lastSample = 0;
unsigned long lastReport = 0;
unsigned long changedAt = 0;
int rawLevel = -1;
int metal = -1;

void printNullable(bool known, bool value) {
  if (!known) {
    Serial.print(F("null"));
  } else if (value) {
    Serial.print(F("true"));
  } else {
    Serial.print(F("false"));
  }
}

void setup() {
#if MATHBOT_SENSOR_CONFIGURED
  pinMode(MATHBOT_SENSOR_PIN, INPUT);
#endif
  Serial.begin(115200);
}

void loop() {
  const unsigned long now = millis();
#if MATHBOT_SENSOR_CONFIGURED
  if (now - lastSample >= SampleMs) {
    lastSample = now;
    const int current = digitalRead(MATHBOT_SENSOR_PIN);
    if (current != rawLevel) {
      rawLevel = current;
      changedAt = now;
      metal = -1;
    }
    if (now - changedAt >= ConfirmMs) {
      metal = rawLevel == MATHBOT_SENSOR_ACTIVE;
    }
  }
#endif
  if (now - lastReport >= TelemetryMs) {
    lastReport = now;
    Serial.print(F("{\"protocol\":\"mathbot-diag/1\",\"ms\":"));
    Serial.print(now);
    Serial.print(F(",\"raw\":"));
    printNullable(rawLevel >= 0, rawLevel == HIGH);
    Serial.print(F(",\"metal\":"));
    printNullable(metal >= 0, metal == 1);
    Serial.println(F("}"));
  }
}

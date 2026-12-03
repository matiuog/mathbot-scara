// MathBot SCARA, Arduino UNO + CNC Shield V3. Monitor serie a 115200, Nueva linea.
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <EEPROM.h>

constexpr byte STEP[] = {2, 3, 4};  // J1/X, J2/Y, Z
constexpr byte DIR[] = {5, 6, 7};
constexpr byte ENABLE = 8;
constexpr byte STEP_A = 12;
constexpr byte MAGNET_PIN = A1;  // Plano MathBot: entrada del MOSFET, activo en HIGH.
constexpr unsigned long MAGNET_MAX_MS = 20000;
constexpr unsigned int PHYSICS_Z_PERIOD_US = 6500;

constexpr float L1_MM = 228.0f;
constexpr float L2_MM = 136.5f;  // La punta del Sharpie va centrada en J3.
// Curva de SantiMerino/MathBot, python/scara_modelo.py, con su giro de 180 grados.
constexpr float ROSE_A_MM = 102.9f;
constexpr float ROSE_STRETCH = 1.3552f;
constexpr float TRACE_MM_S = 4.0f;
constexpr int SEGMENTS = 240;
constexpr int PETALS = 3;
constexpr int ARC_KNOTS = 40;
constexpr unsigned int JOG_PERIOD_US = 10000;
constexpr unsigned int SLOW_J2_PERIOD_US = 40000;
constexpr unsigned int PLANAR_TRANSIT_PERIOD_US = 12000;

struct RoseLayout {
  float scale;
  float centerX;  // Milimetros desde J1, sobre la linea del brazo recto.
  float centerY;  // Milimetros hacia el lado antihorario de esa linea.
  float rotationDeg;
  byte panelId;
};

constexpr RoseLayout TEST_ROSE = {0.30f, 328.0f, 0.0f, 0.0f, 0};
constexpr RoseLayout HORIZONTAL_ROSE = {0.83f, 271.5f, 0.0f, 0.0f, 1};
constexpr RoseLayout FULL_ROSE = {1.0f, 253.0f, 0.0f, 0.0f, 2};
constexpr RoseLayout FULL_HORIZONTAL_ROSE = {1.0f, 227.0f, 14.0f, 127.0f, 3};
// En este modo el cero manual es el centro del dibujo con el codo plegado.
constexpr RoseLayout EASY_ROSE = {0.18f, 328.0f, 0.0f, 0.0f, 4};
constexpr float EASY_HOME_J1_DEG = 19.56102f;
constexpr float EASY_HOME_J2_DEG = -53.56456f;
const RoseLayout *rose = &FULL_HORIZONTAL_ROSE;

// Medidas de cuerda de la muneca con 100 pulsos y los brazos rectos.
constexpr float FIXED_J1_CHORD_MM = 61.0f;
constexpr float FIXED_J2_CHORD_MM = 30.0f;
constexpr float FIXED_J1_LIMIT = 68.0f;
constexpr float FIXED_J2_LIMIT = -134.0f;
constexpr float FIXED_VERTICAL_J1_LIMIT = 67.0f;
constexpr float FIXED_VERTICAL_J2_LIMIT = -116.0f;
constexpr int FIXED_EEPROM_ADDRESS = 1000;
// Cambiar la firma si se cambia el recorrido fijo o sus escalas.
constexpr uint32_t FIXED_EEPROM_SIGNATURE = 0x4D425201UL;
constexpr int FIXED_DEPTH_ADDRESS = FIXED_EEPROM_ADDRESS + sizeof(uint32_t);
constexpr int FIXED_VERTICAL_ADDRESS = FIXED_DEPTH_ADDRESS + 2 * sizeof(uint16_t);
constexpr long FIXED_DEPTH_MAX = 1000;

// Prueba fisica con +25 pulsos: J1/J2 giran antihorario desde arriba y Z baja.
// J1: j1 100 desplazo la muneca unos 61 mm con el brazo recto.
// Paso completo y reduccion nominal 20:1 predicen 57 mm.
float pulsesPerDegJ1 = 200.0f * 20 / 360;
// J2: 100 pulsos desplazaron la muneca ~30 mm de forma repetible.
// Cuerda de 30 mm en un radio de 136.5 mm -> 12.62 grados.
float pulsesPerDegJ2 = 7.9252f;
constexpr int ELBOW_SIGN = -1;  // Codo horario para que la base gire hacia el lado de la mesa.

// Recorridos comprobados por el operador a partir de la marca de cero. Solo RAM.
float maxJ1Deg = 0;
float minJ2Deg = 0;
float maxDownMm = 0;
float pulsesPerMmZ = 0;

long pos[3] = {};
long contactPulses = 0;
bool referenced = false;
bool dryPassed = false;
bool atStart = false;
bool enabled = false;
bool fixedSetup = false;
bool fixedStored = false;
bool fixedTested = false;
bool teachingZ = false;
long fixedDepth = 0;
uint16_t roseArc[PETALS][ARC_KNOTS + 1] = {};
int petalEnds[PETALS] = {};
char line[25];
byte length = 0;
bool overflow = false;
bool panelActive = false;
long physicsPickup = 0;
int physicsDirection = 1;
bool physicsDryPassed = false;
bool physicsAtDrop = false;
bool magnetActive = false;
unsigned long magnetStarted = 0;
unsigned long lastPoseMs = 0;

void reportPose() {
  const unsigned long now = millis();
  if (!panelActive || now - lastPoseMs < 120 || Serial.availableForWrite() < 40) return;

  char message[40];
  const int count = snprintf(message, sizeof(message), "@pose %ld %ld %ld %u\n",
    pos[0], pos[1], pos[2], static_cast<unsigned int>(magnetActive));
  if (count > 0 && count < static_cast<int>(sizeof(message))) {
    Serial.write(reinterpret_cast<const uint8_t *>(message), count);
    lastPoseMs = now;
  }
}

void setMagnet(bool on) {
  digitalWrite(MAGNET_PIN, on ? HIGH : LOW);
  magnetActive = on;
  if (on) magnetStarted = millis();
}

void status() {
  Serial.print(F("Pulsos DIR alto (+) / bajo (-) respecto a h, J1 J2 Z: "));
  for (byte axis = 0; axis < 3; ++axis) {
    Serial.print(pos[axis]);
    Serial.print(' ');
  }
  Serial.println();
}

// Las ordenes del panel empiezan con @ y terminan con una captura del estado.
// Los comandos de texto habituales mantienen sus respuestas para el Monitor Serie.
void panelStatus() {
  Serial.print(F("@state 1 "));
  Serial.print(referenced);
  Serial.print(' ');
  Serial.print(dryPassed);
  Serial.print(' ');
  Serial.print(atStart);
  Serial.print(' ');
  Serial.print(enabled);
  for (byte axis = 0; axis < 3; ++axis) {
    Serial.print(' ');
    Serial.print(pos[axis]);
  }
  Serial.print(' ');
  Serial.print(contactPulses);
  Serial.print(' ');
  Serial.print(pulsesPerMmZ, 3);
  Serial.print(' ');
  Serial.print(maxJ1Deg, 3);
  Serial.print(' ');
  Serial.print(minJ2Deg, 3);
  Serial.print(' ');
  Serial.print(maxDownMm, 3);
  Serial.print(' ');
  Serial.print(rose->panelId);
  Serial.print(' ');
  Serial.print(pulsesPerDegJ1, 4);
  Serial.print(' ');
  Serial.print(pulsesPerDegJ2, 4);
  Serial.print(' ');
  Serial.print(pulsesPerMmZ > 0 ? physicsPickup / pulsesPerMmZ : 0, 3);
  Serial.print(' ');
  Serial.print(physicsDirection);
  Serial.print(' ');
  Serial.print(physicsDryPassed);
  Serial.print(' ');
  Serial.print(physicsAtDrop);
  Serial.print(' ');
  Serial.print(fixedSetup);
  Serial.print(' ');
  Serial.print(fixedStored);
  Serial.print(F(" 1 "));  // Este firmware transmite @pose durante el movimiento.
  Serial.print(fixedDepth);
  Serial.print(' ');
  Serial.print(teachingZ);
  Serial.println(F(" 1"));  // Admite dibujo directo con la hoja vertical.
}

void help() {
  Serial.println(F("h: registrar cero manual | s: contadores | v: vista previa sin movimiento"));
  Serial.println(F("tam prueba / tam horizontal / tam real: rosa al 30% / 83% / 100%"));
  Serial.println(F("tam realh: rosa al 100% en hoja horizontal, figura girada"));
  Serial.println(F("hf: fijar cero con montaje fijo | gf: guardar ensayo fijo | rf: volver a ensayar"));
  Serial.println(F("zt: ajustar altura fija con z +/-pulsos | zg: guardar y volver | rd: dibujar directamente"));
  Serial.println(F("tam facil: rosa pequena con cero manual en el centro y codo plegado"));
  Serial.println(F("j1 25 / j2 -25 / z 25: jog manual en pulsos (+/-1 a 100)"));
  Serial.println(F("j2l -25 / j2l 25: prueba lenta del codo (25 pulsos/s)"));
  Serial.println(F("lim J1 J2: limites confirmados (grados, J1 positivo y J2 negativo)"));
  Serial.println(F("calxy d1 d2: distancias de la muneca en mm con 100 pulsos por eje"));
  Serial.println(F("m: verificar el centro de la rosa con Z arriba; b: volver al cero"));
  Serial.println(F("calz mm: bajada medida con z 100, despues de volver a la marca alta"));
  Serial.println(F("zlim mm: bajada maxima confirmada desde arriba"));
  Serial.println(F("zmm mm: ajustar Z tras p (positivo baja, negativo sube, maximo 5 mm)"));
  Serial.println(F("r: rosa en seco | p: ir al inicio elevado | c: guardar contacto"));
  Serial.println(F("d: dibujar; baja al contacto guardado si Z esta arriba"));
  Serial.println(F("dm: dibujar con Z fijo; al 100%, coloca el plumon a mano despues de p"));
  Serial.println(F("b: volver desde el inicio de la rosa sin dibujar"));
  Serial.println(F("!: detener e invalidar la referencia. Mantiene la retencion."));
  Serial.println(F("fis mm +/-1: recogida y sentido J1 | fise: ensayar | fisr: recoger | fisv: regresar | fism: pulso del iman"));
}

bool fullSizeRose() {
  return rose == &FULL_ROSE || rose == &FULL_HORIZONTAL_ROSE;
}

int fixedApprovalAddress() {
  return rose == &FULL_ROSE ? FIXED_VERTICAL_ADDRESS : FIXED_EEPROM_ADDRESS;
}

void loadFixedApproval() {
  uint32_t signature;
  EEPROM.get(fixedApprovalAddress(), signature);
  fixedStored = fullSizeRose() && signature == FIXED_EEPROM_SIGNATURE;
}

void clearFixedApproval() {
  if (fixedStored) {
    EEPROM.put(fixedApprovalAddress(), uint32_t(0));
    fixedStored = false;
  }
  fixedTested = false;
}

void stopMotion() {
  if (fixedSetup) clearFixedApproval();
  fixedSetup = false;
  setMagnet(false);
  physicsDryPassed = physicsAtDrop = false;
  referenced = dryPassed = atStart = false;
  teachingZ = false;
  contactPulses = 0;
  length = 0;
  overflow = false;
  Serial.println(F("Parado. Verifica la posicion y registra el cero manual otra vez."));
}

bool stopRequested() {
  if (magnetActive && millis() - magnetStarted >= MAGNET_MAX_MS) {
    stopMotion();
    Serial.println(F("Se alcanzo el tiempo maximo del electroiman."));
    return true;
  }
  while (Serial.available()) {
    if (Serial.read() == '!') {
      stopMotion();
      return true;
    }
  }
  return false;
}

// Interpolacion coordinada en pasos. Se mantiene el EN comun para sostener Z.
bool moveTo(long j1, long j2, long z, unsigned int periodUs) {
  const long target[] = {j1, j2, z};
  long delta[3], error[3] = {};
  int direction[3];
  long total = 0;
  for (byte axis = 0; axis < 3; ++axis) {
    const long difference = target[axis] - pos[axis];
    direction[axis] = difference >= 0 ? 1 : -1;
    delta[axis] = labs(difference);
    if (delta[axis]) digitalWrite(DIR[axis], difference > 0 ? HIGH : LOW);
    if (delta[axis] > total) total = delta[axis];
  }
  if (stopRequested()) return false;
  if (!total) return true;
  if (!enabled) {
    digitalWrite(ENABLE, LOW);
    enabled = true;
    delay(20);
  }
  delayMicroseconds(20);
  for (long step = 0; step < total; ++step) {
    if (stopRequested()) return false;
    byte mask = 0;
    for (byte axis = 0; axis < 3; ++axis) {
      error[axis] += delta[axis];
      if (error[axis] >= total) {
        error[axis] -= total;
        pos[axis] += direction[axis];
        digitalWrite(STEP[axis], HIGH);
        mask |= 1 << axis;
      }
    }
    delayMicroseconds(20);
    for (byte axis = 0; axis < 3; ++axis) {
      if (mask & (1 << axis)) digitalWrite(STEP[axis], LOW);
    }
    reportPose();
    if (periodUs > 16000) {
      delay(periodUs / 1000);
      if (periodUs % 1000) delayMicroseconds(periodUs % 1000);
    } else {
      delayMicroseconds(periodUs);
    }
  }
  return !stopRequested();
}

void localRosePoint(float travel, float &x, float &y) {
  const float t = 5.0f * PI / 6.0f + travel;
  const float rho = ROSE_A_MM * cosf(3.0f * t);
  x = rho * cosf(t);
  y = ROSE_STRETCH * rho * sinf(t);
}

// Avance I: invertir la longitud de arco acumulada y conservar los cruces por el polo.
void buildRoseArc() {
  unsigned long total = 0;
  for (int petal = 0; petal < PETALS; ++petal) {
    float lengthMm = 0, previousX = 0, previousY = 0;
    for (int knot = 1; knot <= ARC_KNOTS; ++knot) {
      float x, y;
      localRosePoint((petal + float(knot) / ARC_KNOTS) * PI / PETALS, x, y);
      lengthMm += hypotf(x - previousX, y - previousY);
      roseArc[petal][knot] = lroundf(lengthMm * 100.0f);
      previousX = x;
      previousY = y;
    }
    total += roseArc[petal][ARC_KNOTS];
  }
  unsigned long cumulative = 0;
  for (int petal = 0; petal < PETALS; ++petal) {
    cumulative += roseArc[petal][ARC_KNOTS];
    petalEnds[petal] = (SEGMENTS * cumulative + total / 2) / total;
  }
}

void rosePoint(int sample, float &x, float &y) {
  int petal = 0;
  while (sample > petalEnds[petal]) ++petal;
  const int first = petal == 0 ? 0 : petalEnds[petal - 1];
  if (sample == first || sample == petalEnds[petal]) {
    x = rose->centerX;
    y = rose->centerY;
    return;
  }
  const uint16_t *arc = roseArc[petal];
  const float target = float(sample - first) * arc[ARC_KNOTS] / (petalEnds[petal] - first);
  int low = 0, high = ARC_KNOTS;
  while (high - low > 1) {
    const int middle = (low + high) / 2;
    if (arc[middle] < target) low = middle;
    else high = middle;
  }
  const float fraction = (target - arc[low]) / (arc[high] - arc[low]);
  float localX, localY;
  localRosePoint((petal + (low + fraction) / ARC_KNOTS) * PI / PETALS, localX, localY);
  const float angle = rose->rotationDeg * DEG_TO_RAD;
  const float cosAngle = cosf(angle);
  const float sinAngle = sinf(angle);
  x = rose->centerX + rose->scale * (cosAngle * localX - sinAngle * localY);
  y = rose->centerY + rose->scale * (sinAngle * localX + cosAngle * localY);
}

bool inverseKinematics(float x, float y, float &j1, float &j2) {
  const float c = (x * x + y * y - L1_MM * L1_MM - L2_MM * L2_MM) / (2 * L1_MM * L2_MM);
  if (c <= -1.0f || c >= 1.0f) return false;
  const float q2 = ELBOW_SIGN * acosf(c);
  j2 = q2 * RAD_TO_DEG;
  j1 = (atan2f(y, x) - atan2f(L2_MM * sinf(q2), L1_MM + L2_MM * cosf(q2))) * RAD_TO_DEG;
  if (rose == &EASY_ROSE) {
    j1 -= EASY_HOME_J1_DEG;
    j2 -= EASY_HOME_J2_DEG;
  }
  return true;
}

bool checkPath(float j1Limit, float j2Limit, bool preview, int *entry = nullptr) {
  float high1 = 0, low2 = 0;
  float x, y;
  float distance = 0;
  rosePoint(0, x, y);
  bool fits = true;
  long bestTravel = 0, bestTotal = 0;
  for (int sample = 0; sample <= SEGMENTS; ++sample) {
    if (stopRequested()) return false;
    const float previousX = x, previousY = y;
    rosePoint(sample, x, y);
    float j1, j2;
    if (!inverseKinematics(x, y, j1, j2)) {
      Serial.println(F("Hay puntos fuera del alcance o con el brazo singular."));
      return false;
    }
    if (preview) distance += hypotf(x - previousX, y - previousY);
    if (entry && sample < SEGMENTS) {
      const long stepsJ1 = labs(lroundf(j1 * pulsesPerDegJ1));
      const long stepsJ2 = labs(lroundf(j2 * pulsesPerDegJ2));
      const long travel = max(stepsJ1, stepsJ2);
      const long combined = stepsJ1 + stepsJ2;
      if (sample == 0 || travel < bestTravel || (travel == bestTravel && combined < bestTotal)) {
        *entry = sample;
        bestTravel = travel;
        bestTotal = combined;
      }
    }
    if (rose == &EASY_ROSE) {
      if (fabsf(j1) > high1) high1 = fabsf(j1);
      if (-fabsf(j2) < low2) low2 = -fabsf(j2);
      fits &= fabsf(j1) <= j1Limit && fabsf(j2) <= -j2Limit;
    } else {
      if (j1 > high1) high1 = j1;
      if (j2 < low2) low2 = j2;
      fits &= j1 >= 0 && j1 <= j1Limit && j2 >= j2Limit && j2 <= 0;
    }
  }
  if (preview) {
    Serial.print(F("Rosa (% escala): "));
    Serial.print(rose->scale * 100, 0);
    Serial.print(F(" / centro X Y (mm): "));
    Serial.print(rose->centerX, 1);
    Serial.print(' ');
    Serial.println(rose->centerY, 1);
    Serial.print(F("Longitud de trazo (mm): "));
    Serial.println(distance, 1);
    Serial.print(rose == &EASY_ROSE ? F("Recorrido en ambos sentidos desde h en grados: J1 +/-") :
                                    F("Recorrido minimo desde h en grados: J1 +"));
    Serial.print(high1, 2);
    Serial.print(rose == &EASY_ROSE ? F(" / J2 +/-") : F(" / J2 "));
    Serial.println(rose == &EASY_ROSE ? -low2 : low2, 2);
    Serial.println(fits ? F("Dentro de limites guardados.") : F("Confirma el recorrido fisico y usa lim."));
  }
  return fits;
}

unsigned int roseTransitPeriod() {
  return fullSizeRose() ? SLOW_J2_PERIOD_US : PLANAR_TRANSIT_PERIOD_US;
}

bool goToRoseStart(int sample = 0) {
  float x, y;
  rosePoint(sample, x, y);
  float j1, j2;
  if (!inverseKinematics(x, y, j1, j2)) return false;
  return moveTo(lroundf(j1 * pulsesPerDegJ1), lroundf(j2 * pulsesPerDegJ2), pos[2], roseTransitPeriod());
}

bool traceRose(int entry = 0) {
  float previousX, previousY;
  rosePoint(entry, previousX, previousY);
  const bool easy = rose == &EASY_ROSE;
  const bool slow = easy || fullSizeRose();
  const float minPeriodUs = fullSizeRose() ? SLOW_J2_PERIOD_US : easy ? 30000.0f : JOG_PERIOD_US;
  for (int sample = 1; sample <= SEGMENTS; ++sample) {
    float x, y, j1, j2;
    rosePoint((entry + sample) % SEGMENTS, x, y);
    if (!inverseKinematics(x, y, j1, j2)) return false;
    const long target1 = lroundf(j1 * pulsesPerDegJ1);
    const long target2 = lroundf(j2 * pulsesPerDegJ2);
    const long pulses = max(labs(target1 - pos[0]), labs(target2 - pos[1]));
    if (!pulses) continue;
    // Duracion por longitud del tramo, limitada por la cadencia de los motores.
    const float durationUs = 1.0e6f * hypotf(x - previousX, y - previousY) / (slow ? 2.5f : TRACE_MM_S);
    const auto periodUs = static_cast<unsigned int>(
      constrain(durationUs / pulses, minPeriodUs, slow ? 50000.0f : 40000.0f));
    if (!moveTo(target1, target2, pos[2], periodUs)) return false;
    previousX = x;
    previousY = y;
  }
  return true;
}

bool atHome() {
  return pos[0] == 0 && pos[1] == 0 && pos[2] == 0;
}

void setFixedLimits() {
  maxJ1Deg = rose == &FULL_ROSE ? FIXED_VERTICAL_J1_LIMIT : FIXED_J1_LIMIT;
  minJ2Deg = rose == &FULL_ROSE ? FIXED_VERTICAL_J2_LIMIT : FIXED_J2_LIMIT;
}

void selectRose(const char *option) {
  const RoseLayout *next;
  if (!strcmp(option, "prueba")) {
    next = &TEST_ROSE;
  } else if (!strcmp(option, "horizontal")) {
    next = &HORIZONTAL_ROSE;
  } else if (!strcmp(option, "real")) {
    next = &FULL_ROSE;
  } else if (!strcmp(option, "realh")) {
    next = &FULL_HORIZONTAL_ROSE;
  } else if (!strcmp(option, "facil")) {
    next = &EASY_ROSE;
  } else {
    Serial.println(F("Usa tam prueba, tam horizontal, tam real, tam realh o tam facil."));
    return;
  }
  const bool changesHome = (rose == &EASY_ROSE) != (next == &EASY_ROSE);
  if (atStart || physicsAtDrop || pos[2] != 0 || (!changesHome && !atHome())) {
    Serial.println(F("Vuelve a la posicion inicial con Z arriba antes de cambiar el tamano."));
    return;
  }
  const bool keepFixed = fixedSetup && (next == &FULL_ROSE || next == &FULL_HORIZONTAL_ROSE);
  rose = next;
  loadFixedApproval();
  fixedSetup = keepFixed;
  fixedTested = false;
  dryPassed = keepFixed && fixedStored;
  contactPulses = 0;
  if (keepFixed) setFixedLimits();
  if (changesHome) {
    referenced = false;
    maxJ1Deg = minJ2Deg = 0;
    physicsPickup = 0;
    physicsDryPassed = false;
    Serial.println(F("Cambio de referencia. Coloca fisicamente el brazo y registra h."));
  }
  checkPath(maxJ1Deg, minJ2Deg, true);
}

bool zWithinLimit(long pulses) {
  return pulsesPerMmZ > 0 && maxDownMm > 0 && pulses >= 0 && pulses <= floorf(maxDownMm * pulsesPerMmZ);
}

void setPlanarLimits(const char *argument) {
  if (!referenced || !atHome()) {
    Serial.println(F("Configura lim desde el cero manual."));
    return;
  }
  char *end;
  const float j1 = strtod(argument, &end);
  if (end == argument || *end != ' ') {
    Serial.println(F("Formato: lim J1 J2, en grados."));
    return;
  }
  const float j2 = strtod(end, &end);
  if (*end || !(j1 > 0 && j1 < 180 && j2 < 0 && j2 > -180)) {
    Serial.println(F("Usa J1 positivo y J2 negativo (grados)."));
    return;
  }
  if (!checkPath(j1, j2, true)) return;
  if (fixedSetup) clearFixedApproval();
  fixedSetup = false;
  maxJ1Deg = j1;
  minJ2Deg = j2;
  dryPassed = false;
  Serial.println(F("Limites J1/J2 guardados hasta apagar o reiniciar."));
}

void applyPlanarScale(float d1, float d2) {
  pulsesPerDegJ1 = 100.0f / (2.0f * asinf(d1 / (2.0f * (L1_MM + L2_MM))) * RAD_TO_DEG);
  pulsesPerDegJ2 = 100.0f / (2.0f * asinf(d2 / (2.0f * L2_MM)) * RAD_TO_DEG);
  physicsDryPassed = false;
  dryPassed = false;
  contactPulses = 0;
}

void calibrateXY(const char *argument) {
  if (rose == &EASY_ROSE) {
    Serial.println(F("Calibra J1/J2 en tam prueba con los brazos rectos."));
    return;
  }
  if (!referenced || !atHome()) {
    Serial.println(F("Vuelve al cero manual antes de calibrar J1/J2."));
    return;
  }
  char *end;
  const float d1 = strtod(argument, &end);
  if (end == argument || *end != ' ') {
    Serial.println(F("Formato: calxy mmJ1 mmJ2."));
    return;
  }
  const float d2 = strtod(end, &end);
  // Para los micropasos actuales, estas cotas evitan aceptar los cm como mm.
  if (*end || !(d1 >= 25.0f && d1 <= 110.0f && d2 >= 12.0f && d2 <= 55.0f)) {
    Serial.println(F("Comprueba las distancias de 100 pulsos: usa milimetros, no centimetros."));
    return;
  }
  if (fixedSetup) clearFixedApproval();
  fixedSetup = false;
  applyPlanarScale(d1, d2);
  Serial.println(F("Escalas J1/J2 guardadas. Verifica el centro con el plumon arriba."));
}

void calibrateZ(const char *argument) {
  if (!referenced || !atHome()) {
    Serial.println(F("Vuelve a la marca alta y al cero de J1/J2 antes de calz."));
    return;
  }
  char *end;
  const float mm = strtod(argument, &end);
  if (end == argument || *end || !(mm >= 0.01f && mm <= 100.0f)) {
    Serial.println(F("Usa calz seguido de los mm medidos al bajar con z 100."));
    return;
  }
  pulsesPerMmZ = 100.0f / mm;
  maxDownMm = 0;
  physicsPickup = 0;
  physicsDryPassed = false;
  contactPulses = 0;
  Serial.print(F("Calibracion de Z en pulsos/mm: "));
  Serial.println(pulsesPerMmZ, 2);
}

void setZLimit(const char *argument) {
  if (pulsesPerMmZ <= 0) {
    Serial.println(F("Calibra Z con calz antes de configurar zlim."));
    return;
  }
  if (!referenced || pos[2] != 0 || (!atHome() && !atStart)) {
    Serial.println(F("Configura zlim con Z en la marca alta, desde h o despues de p."));
    return;
  }
  char *end;
  const float mm = strtod(argument, &end);
  if (*end || !(mm > 0 && mm <= 400)) {
    Serial.println(F("Usa zlim seguido del recorrido confirmado en mm, mayor que 0."));
    return;
  }
  maxDownMm = mm;
  if (!zWithinLimit(contactPulses)) contactPulses = 0;
  if (!zWithinLimit(physicsPickup)) {
    physicsPickup = 0;
    physicsDryPassed = false;
  }
  Serial.print(F("Limite Z hacia abajo (mm): "));
  Serial.println(maxDownMm, 2);
}

void moveZAtStart(long pulses) {
  if (teachingZ) {
    const long target = pos[2] + pulses;
    if (target < 0 || target > FIXED_DEPTH_MAX) {
      Serial.println(F("Limite Z alcanzado. Ajusta el plumon en su soporte si hace falta."));
      return;
    }
    if (moveTo(pos[0], pos[1], target, JOG_PERIOD_US)) {
      Serial.print(F("Bajada en pulsos: "));
      Serial.println(pos[2]);
    }
    return;
  }
  if (!dryPassed || !atStart || maxDownMm <= 0) {
    Serial.println(F("Para ajustar contacto usa r, p y confirma zlim."));
    return;
  }
  const long target = pos[2] + pulses;
  if (!zWithinLimit(target)) {
    Serial.println(F("Limite Z alcanzado."));
    return;
  }
  if (!moveTo(pos[0], pos[1], target, JOG_PERIOD_US)) return;
  Serial.print(F("Z hacia abajo desde h (mm nominales): "));
  Serial.println(pos[2] / pulsesPerMmZ, 3);
}

void jogZmm(const char *argument) {
  if (pulsesPerMmZ <= 0) {
    Serial.println(F("Calibra Z con calz antes de usar zmm."));
    return;
  }
  char *end;
  const float mm = strtod(argument, &end);
  if (*end || !isfinite(mm) || fabsf(mm) > 5) {
    Serial.println(F("Usa zmm entre -5 y 5 mm; decimales con punto."));
    return;
  }
  const long pulses = lroundf(mm * pulsesPerMmZ);
  if (pulses) moveZAtStart(pulses);
}

void saveContact() {
  if (!dryPassed || !atStart || pos[2] == 0 || !zWithinLimit(pos[2])) {
    Serial.println(F("En el inicio de la rosa, baja hasta tocar el papel antes de c."));
    return;
  }
  contactPulses = pos[2];
  Serial.print(F("Contacto guardado, bajada en mm nominales: "));
  Serial.println(contactPulses / pulsesPerMmZ, 3);
}

void configurePhysics(const char *argument) {
  if (!referenced || !atHome()) {
    Serial.println(F("Parte del cero manual para configurar Fisica."));
    return;
  }
  char *end;
  const float depth = strtod(argument, &end);
  if (end == argument || *end != ' ' || !(depth >= 40.0f && depth <= maxDownMm)) {
    Serial.println(F("Configura Z y mide una bajada de al menos 40 mm dentro del tope."));
    return;
  }
  const long direction = strtol(end, &end, 10);
  if (*end || (direction != 1 && direction != -1)) {
    Serial.println(F("Formato: fis profundidad_mm 1 o fis profundidad_mm -1."));
    return;
  }
  physicsPickup = lroundf(depth * pulsesPerMmZ);
  physicsDirection = direction;
  physicsDryPassed = false;
  Serial.println(F("Recogida guardada. Ensaya sin carga ni electroiman."));
}

bool physicsPause(unsigned long durationMs) {
  const unsigned long start = millis();
  while (millis() - start < durationMs) {
    if (stopRequested()) return false;
    reportPose();
    delay(10);
  }
  return !stopRequested();
}

void testMagnet() {
  if (!referenced || atStart || physicsAtDrop || pos[0] || pos[1] || !zWithinLimit(pos[2])) {
    Serial.println(F("Prueba el iman en la posicion de recogida, con la pieza apoyada y Z dentro del limite."));
    return;
  }
  if (stopRequested()) return;
  setMagnet(true);
  if (!physicsPause(500)) return;
  setMagnet(false);
  Serial.println(F("Pulso de electroiman terminado."));
}

void runPhysics(bool loaded) {
  const long lift = lroundf(40.0f * pulsesPerMmZ);
  if (!referenced || !atHome() || lift <= 0 || physicsPickup < lift || !zWithinLimit(physicsPickup)) {
    Serial.println(F("Confirma el cero, la calibracion de Z y la altura de recogida."));
    return;
  }
  if (loaded && !physicsDryPassed) {
    Serial.println(F("Completa el ensayo de Fisica y regresa a la marca antes de recoger."));
    return;
  }
  const long turn = lroundf(physicsDirection * 90.0f * pulsesPerDegJ1);
  const float holdMs = 850.0f + lift * (PHYSICS_Z_PERIOD_US + 100.0f) / 1000.0f
                     + labs(turn) * (JOG_PERIOD_US + 100.0f) / 1000.0f;
  if (loaded && holdMs >= MAGNET_MAX_MS) {
    Serial.println(F("El ciclo supera 20 s de iman. Revisa la calibracion de Z y el tiempo del equipo."));
    return;
  }
  dryPassed = false;
  physicsDryPassed = false;
  Serial.println(F("Fisica: bajando a la pieza."));
  if (!moveTo(0, 0, physicsPickup, PHYSICS_Z_PERIOD_US)) return;
  if (loaded) {
    setMagnet(true);
    if (!physicsPause(300)) return;
  }
  Serial.println(F("Fisica: subiendo 40 mm."));
  if (!moveTo(0, 0, physicsPickup - lift, PHYSICS_Z_PERIOD_US)) return;
  Serial.println(F("Fisica: girando J1 90 grados."));
  if (!moveTo(turn, 0, physicsPickup - lift, JOG_PERIOD_US)) return;
  setMagnet(false);
  physicsAtDrop = true;
  physicsDryPassed = true;
  Serial.println(loaded ? F("Pieza liberada. El robot quedo sobre la bandeja.") :
                          F("Ensayo de Fisica terminado. Verifica la llegada a la bandeja."));
}

void returnPhysics() {
  if (!referenced || !physicsAtDrop) {
    Serial.println(F("Usa el regreso de Fisica desde la zona de deposito."));
    return;
  }
  if (!moveTo(pos[0], 0, 0, PHYSICS_Z_PERIOD_US) || !moveTo(0, 0, 0, JOG_PERIOD_US)) return;
  physicsAtDrop = false;
  Serial.println(F("De vuelta en el cero manual."));
}

void runRose(char command) {
  if (!referenced) {
    Serial.println(F("Registra el cero manual con h."));
    return;
  }
  const bool direct = command == 'q';
  int entry = 0;
  if (!checkPath(maxJ1Deg, minJ2Deg, false, direct ? &entry : nullptr)) {
    Serial.println(F("Trayectoria fuera de limites. Confirma el recorrido y usa lim o v."));
    return;
  }
  if (teachingZ && command != 'b') {
    Serial.println(F("Guarda la altura fija o regresa al cero antes de dibujar."));
    return;
  }

  if (command == 'b') {
    if (!atStart) {
      Serial.println(F("Usa b desde el inicio de la rosa, despues de p."));
      return;
    }
    const bool passed = dryPassed;
    atStart = dryPassed = teachingZ = false;
    if (!moveTo(pos[0], pos[1], 0, JOG_PERIOD_US) || !moveTo(0, 0, 0, roseTransitPeriod())) return;
    dryPassed = passed;
    Serial.println(F("De vuelta en el cero manual."));
    return;
  } else if (command == 'u') {
    const bool canDrawHere = fullSizeRose() ? atStart && pos[2] == 0 : rose == &EASY_ROSE && atHome() && !atStart;
    if (!dryPassed || !canDrawHere) {
      Serial.println(F("Completa r. Al 100%, usa p con Z arriba antes de apoyar el plumon."));
      return;
    }
    if (!traceRose()) return;
    if (fullSizeRose()) {
      Serial.println(F("Rosa terminada. Levanta el plumon a mano antes de regresar al cero."));
      return;
    }
  } else if (command == 'd' || command == 'q') {
    if (direct && (!fixedSetup || !fixedDepth || !atHome() || atStart || physicsAtDrop)) {
      Serial.println(F("Fija el cero en tus marcas y guarda la altura para dibujar directamente."));
      return;
    }
    if (!direct && (!dryPassed || (!atHome() && !atStart))) {
      Serial.println(F("Completa r y parte de h o del inicio de la rosa (p)."));
      return;
    }
    const long drawZ = direct ? fixedDepth : (pos[2] > 0 ? pos[2] : contactPulses);
    if (!direct && (drawZ == 0 || !zWithinLimit(drawZ))) {
      Serial.println(F("Usa p, ajusta Z al papel y guarda el contacto con c."));
      return;
    }
    if (!atStart && !goToRoseStart(entry)) return;
    if (!moveTo(pos[0], pos[1], drawZ, JOG_PERIOD_US)) return;
    atStart = false;
    if (!traceRose(entry) || !moveTo(pos[0], pos[1], 0, JOG_PERIOD_US)) return;
  } else {
    if (!atHome() || (command == 'p' && !dryPassed)) {
      Serial.println(F("Parte del cero manual. Para p, completa primero r."));
      return;
    }
    if (!goToRoseStart()) return;
    if (command == 'p' || command == 'm') {
      atStart = true;
      if (command == 'm') {
        dryPassed = false;
        Serial.println(F("Centro de prueba. Compara con la marca, luego vuelve con b."));
      } else {
        Serial.println(F("Inicio de rosa. Baja Z por tramos y verifica el contacto."));
      }
      return;
    }
    if (!traceRose()) return;
  }

  if (!moveTo(0, 0, 0, roseTransitPeriod())) return;
  if (command != 'q') dryPassed = true;
  if (command == 'r' && fixedSetup) fixedTested = true;
  Serial.println(command == 'r' ? F("Barrido en seco terminado.") :
                 command == 'u' ? F("Rosa terminada. Levanta el plumon del papel a mano.") : F("Rosa terminada."));
}

void jog(byte axis, const char *argument, unsigned int periodUs) {
  if (!referenced) {
    Serial.println(F("Registra el cero manual con h."));
    return;
  }
  if (physicsAtDrop) {
    Serial.println(F("Usa el regreso de Fisica antes de mover ejes por separado."));
    return;
  }
  char *end;
  const long amount = strtol(argument, &end, 10);
  if (*end || !amount || amount < -100 || amount > 100) {
    Serial.println(F("Usa un entero de -100 a 100, distinto de 0."));
    return;
  }
  long target[] = {pos[0], pos[1], pos[2]};
  target[axis] += amount;
  if (atStart) {
    if (axis == 2) {
      moveZAtStart(amount);
    } else {
      Serial.println(F("En el inicio de la rosa solo se permite ajustar Z."));
    }
    return;
  }
  dryPassed = false;
  physicsDryPassed = false;
  if (moveTo(target[0], target[1], target[2], periodUs)) status();
}

void setManualHome() {
  pos[0] = pos[1] = pos[2] = 0;
  referenced = true;
  dryPassed = atStart = false;
  teachingZ = false;
  fixedSetup = fixedTested = false;
  contactPulses = 0;
  physicsPickup = 0;
  physicsDryPassed = physicsAtDrop = false;
}

void setFixedHome() {
  if (!fullSizeRose() || atStart || physicsAtDrop) {
    Serial.println(F("Usa el cero fijo en un modo al 100% desde la posicion inicial."));
    return;
  }
  setManualHome();
  applyPlanarScale(FIXED_J1_CHORD_MM, FIXED_J2_CHORD_MM);
  setFixedLimits();
  fixedSetup = true;
  dryPassed = fixedStored;
  Serial.println(fixedStored ? F("Cero fijado. Recorrido guardado listo para repetir.") :
                 F("Cero fijado. Prueba el recorrido en el aire para guardarlo."));
}

void saveFixedApproval() {
  if (!fixedSetup || !referenced || !atHome() || atStart || !dryPassed || !fixedTested) {
    Serial.println(F("Completa el ensayo fijo en el aire antes de guardar."));
    return;
  }
  EEPROM.put(fixedApprovalAddress(), FIXED_EEPROM_SIGNATURE);
  fixedStored = true;
  Serial.println(F("Recorrido fijo guardado en el Arduino."));
}

void teachFixedDepth() {
  if (!fixedSetup || !referenced || !atHome() || atStart || physicsAtDrop) {
    Serial.println(F("Vuelve al cero fijo con el plumon arriba para ajustar su altura."));
    return;
  }
  if (!checkPath(maxJ1Deg, minJ2Deg, false) || !goToRoseStart()) return;
  atStart = teachingZ = true;
  Serial.println(F("Ajusta Z hasta que el plumon roce la hoja y guarda la altura."));
}

void saveFixedDepth() {
  if (!fixedSetup || !referenced || !teachingZ || pos[2] <= 0 || pos[2] > FIXED_DEPTH_MAX) {
    Serial.println(F("Ajusta primero la bajada del plumon para guardar la altura."));
    return;
  }
  const long depth = pos[2];
  runRose('b');
  if (!referenced || !atHome() || atStart) return;
  const uint16_t stored = depth;
  const uint16_t check = ~stored;
  EEPROM.put(FIXED_DEPTH_ADDRESS, stored);
  EEPROM.put(FIXED_DEPTH_ADDRESS + sizeof(stored), check);
  fixedDepth = depth;
  Serial.println(F("Altura guardada. Comprueba que el brazo regreso a sus marcas."));
}

void handleLine() {
  if (!strcmp(line, "h")) {
    setManualHome();
    status();
  } else if (!strcmp(line, "hf")) {
    setFixedHome();
  } else if (!strcmp(line, "gf")) {
    saveFixedApproval();
  } else if (!strcmp(line, "zt")) {
    teachFixedDepth();
  } else if (!strcmp(line, "zg")) {
    saveFixedDepth();
  } else if (!strcmp(line, "rd")) {
    runRose('q');
  } else if (!strcmp(line, "rf")) {
    if (fixedSetup && referenced && atHome() && !atStart && !physicsAtDrop) {
      clearFixedApproval();
      dryPassed = false;
      Serial.println(F("Recorrido fijo pendiente de un nuevo ensayo."));
    } else {
      Serial.println(F("Vuelve al cero fijo antes de repetir el ensayo."));
    }
  } else if (!strcmp(line, "s")) {
    status();
  } else if (!strcmp(line, "v")) {
    checkPath(maxJ1Deg, minJ2Deg, true);
  } else if (!strncmp(line, "tam ", 4)) {
    selectRose(line + 4);
  } else if (!strcmp(line, "c")) {
    saveContact();
  } else if (!strncmp(line, "fis ", 4)) {
    configurePhysics(line + 4);
  } else if (!strcmp(line, "fise") || !strcmp(line, "fisr")) {
    runPhysics(line[3] == 'r');
  } else if (!strcmp(line, "fisv")) {
    returnPhysics();
  } else if (!strcmp(line, "fism")) {
    testMagnet();
  } else if (!strncmp(line, "lim ", 4)) {
    setPlanarLimits(line + 4);
  } else if (!strncmp(line, "calxy ", 6)) {
    calibrateXY(line + 6);
  } else if (!strncmp(line, "calz ", 5)) {
    calibrateZ(line + 5);
  } else if (!strncmp(line, "zlim ", 5)) {
    setZLimit(line + 5);
  } else if (!strncmp(line, "zmm ", 4)) {
    jogZmm(line + 4);
  } else if (!strcmp(line, "dm")) {
    runRose('u');
  } else if (length == 1 && strchr("mrpdb", line[0])) {
    runRose(line[0]);
  } else if (!strncmp(line, "j1 ", 3)) {
    jog(0, line + 3, JOG_PERIOD_US);
  } else if (!strncmp(line, "j2 ", 3)) {
    jog(1, line + 3, JOG_PERIOD_US);
  } else if (!strncmp(line, "j2l ", 4)) {
    jog(1, line + 4, SLOW_J2_PERIOD_US);
  } else if (!strncmp(line, "z ", 2)) {
    jog(2, line + 2, JOG_PERIOD_US);
  } else {
    help();
  }
}

void setup() {
  digitalWrite(MAGNET_PIN, LOW);
  pinMode(MAGNET_PIN, OUTPUT);
  digitalWrite(ENABLE, HIGH);
  pinMode(ENABLE, OUTPUT);
  for (byte axis = 0; axis < 3; ++axis) {
    pinMode(STEP[axis], OUTPUT);
    pinMode(DIR[axis], OUTPUT);
    digitalWrite(STEP[axis], LOW);
  }
  pinMode(STEP_A, OUTPUT);
  digitalWrite(STEP_A, LOW);
  loadFixedApproval();
  uint16_t depth, check;
  EEPROM.get(FIXED_DEPTH_ADDRESS, depth);
  EEPROM.get(FIXED_DEPTH_ADDRESS + sizeof(depth), check);
  fixedDepth = (depth ^ check) == 0xFFFF && depth > 0 && depth <= FIXED_DEPTH_MAX ? depth : 0;
  Serial.begin(115200);
  buildRoseArc();
  Serial.println(F("MathBotRosa USB listo."));
  help();
}

void loop() {
  if (magnetActive && millis() - magnetStarted >= MAGNET_MAX_MS) {
    stopMotion();
    return;
  }
  if (!Serial.available()) return;
  const char ch = Serial.read();
  if (ch == '!') {
    stopMotion();
    if (panelActive) panelStatus();
  } else if (ch == '\r' || ch == '\n') {
    if (overflow) {
      Serial.println(F("Comando demasiado largo."));
    } else if (length) {
      line[length] = '\0';
      if (line[0] == '@') {
        panelActive = true;
        memmove(line, line + 1, length);
        --length;
        if (length) handleLine();
        panelStatus();
      } else {
        handleLine();
      }
    }
    length = 0;
    overflow = false;
  } else if (length < sizeof(line) - 1) {
    line[length++] = ch;
  } else {
    overflow = true;
  }
}

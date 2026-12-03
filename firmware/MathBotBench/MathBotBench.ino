// Prueba simultánea de los cuatro motores
// CNC Shield V3: X, Y, Z y A independiente

const byte HABILITAR = 8;

const byte PASO_X = 2;
const byte DIR_X  = 5;

const byte PASO_Y = 3;
const byte DIR_Y  = 6;

const byte PASO_Z = 4;
const byte DIR_Z  = 7;

const byte PASO_A = 12;
const byte DIR_A  = 13;

const int NUM_PASOS = 150;

void setup() {
  // Mantener los drivers deshabilitados al arrancar
  digitalWrite(HABILITAR, HIGH);
  pinMode(HABILITAR, OUTPUT);

  pinMode(PASO_X, OUTPUT);
  pinMode(DIR_X, OUTPUT);
  pinMode(PASO_Y, OUTPUT);
  pinMode(DIR_Y, OUTPUT);
  pinMode(PASO_Z, OUTPUT);
  pinMode(DIR_Z, OUTPUT);
  pinMode(PASO_A, OUTPUT);
  pinMode(DIR_A, OUTPUT);

  digitalWrite(PASO_X, LOW);
  digitalWrite(PASO_Y, LOW);
  digitalWrite(PASO_Z, LOW);
  digitalWrite(PASO_A, LOW);

  // Sentido inicial de cada motor
  digitalWrite(DIR_X, HIGH);
  digitalWrite(DIR_Y, HIGH);
  digitalWrite(DIR_Z, HIGH);
  digitalWrite(DIR_A, HIGH);

  Serial.begin(9600);
  Serial.println("Listo. Envia p para mover los cuatro motores.");
}

void loop() {
  if (Serial.available() && Serial.read() == 'p') {
    Serial.println("Moviendo...");
    digitalWrite(HABILITAR, LOW);
    delay(100);

    for (int i = 0; i < NUM_PASOS; i++) {
      // Un paso para cada eje al mismo tiempo
      digitalWrite(PASO_X, HIGH);
      digitalWrite(PASO_Y, HIGH);
      digitalWrite(PASO_Z, HIGH);
      digitalWrite(PASO_A, HIGH);
      delayMicroseconds(20);

      digitalWrite(PASO_X, LOW);
      digitalWrite(PASO_Y, LOW);
      digitalWrite(PASO_Z, LOW);
      digitalWrite(PASO_A, LOW);
      delay(20);
    }

    digitalWrite(HABILITAR, HIGH);
    Serial.println("Prueba terminada.");
  }
}

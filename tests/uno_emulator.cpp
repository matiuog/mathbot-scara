// Native test harness for the actual UNO sketch. I/O is restricted to a test pseudoterminal.
#include <array>
#include <chrono>
#include <cstdio>
#include <cstdint>
#include <deque>
#include <fcntl.h>
#include <string>
#include <thread>
#include <unistd.h>

using byte = uint8_t;
using std::min;

constexpr int A1 = 15, A2 = 16;
constexpr int INPUT = 0, OUTPUT = 1, LOW = 0, HIGH = 1;
#define F(text) text

const auto boot = std::chrono::steady_clock::now();
std::array<int, 20> pins = {};
uint32_t micros() {
  return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now() - boot).count();
}
uint32_t millis() { return micros() / 1000; }
void pinMode(int, int) {}
void digitalWrite(int pin, int value) { pins.at(pin) = value; }
int digitalRead(int pin) { return pins.at(pin); }
void delayMicroseconds(unsigned) {}  // GPIO is virtual.

struct {
  std::deque<char> input;
  void begin(unsigned) {}
  int available() { return input.size(); }
  char read() { char ch = input.front(); input.pop_front(); return ch; }
  int availableForWrite() { return 128; }
  void write(const uint8_t *ptr, size_t size) { ::write(STDOUT_FILENO, ptr, size); }
  void print(const char *str) { write(reinterpret_cast<const uint8_t *>(str), std::char_traits<char>::length(str)); }
  void println(long id) { print((std::to_string(id) + "\n").c_str()); }
} Serial;

#include "../firmware/MathBotMotion/MathBotMotion.ino"

int main() {
  if (STEP[2] != 12 || DIR[2] != 13 || STEP[3] != 4 || DIR[3] != 7) return 2;
  fcntl(STDIN_FILENO, F_SETFL, fcntl(STDIN_FILENO, F_GETFL, 0) | O_NONBLOCK);
  pins[A2] = LOW;  // Fixture with an inductive detection.
  setup();
  while (true) {
    char bytes[128];
    const ssize_t len = ::read(STDIN_FILENO, bytes, sizeof(bytes));
    for (ssize_t i = 0; i < len; ++i) Serial.input.push_back(bytes[i]);
    loop();
    std::this_thread::sleep_for(std::chrono::microseconds(95));
  }
}

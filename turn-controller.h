#pragma once
#include <math.h>

// Independent of VEX I/O so the exact controller can be exercised in simulation.
struct IQTurnController {
  enum State { idle, running, completed, failed, cancelled };
  State state = idle;
  long id = 0;
  double target = 0, error = 0, deadline = 0, tolerance = 1;
  double settleSince = -1, lastProgress = 0, bestError = 0;
  int maximum = 35;
  const char* reason = "";

  static double shortest(double delta) {
    double value = fmod(delta + 180.0, 360.0);
    if (value < 0) value += 360.0;
    return value - 180.0;
  }
  const char* status() const {
    switch (state) {
      case running: return "running";
      case completed: return "completed";
      case failed: return "failed";
      case cancelled: return "cancelled";
      default: return "idle";
    }
  }
  void start(long taskId, double rotation, double heading, double angle,
             bool absolute, int maxSpeed, double tol, int timeoutMs, double now) {
    id = taskId;
    target = rotation + (absolute ? shortest(angle - heading) : angle);
    error = target - rotation;
    maximum = maxSpeed;
    tolerance = tol;
    deadline = now + timeoutMs;
    settleSince = -1;
    lastProgress = now;
    bestError = fabs(error);
    reason = "";
    state = running;
  }
  void cancel() {
    if (state == running) { state = cancelled; reason = "stopped"; }
  }
  int update(double now, double rotation, bool sensorReady) {
    if (state != running) return 0;
    error = target - rotation;
    if (!sensorReady || !isfinite(rotation) || !isfinite(error)) {
      state = failed; reason = "inertial_unavailable"; return 0;
    }
    if (fabs(error) <= tolerance) {
      if (settleSince < 0) settleSince = now;
      if (now - settleSince >= 150) state = completed;
      return 0;
    }
    settleSince = -1;
    if (now >= deadline) { state = failed; reason = "timeout"; return 0; }
    if (fabs(error) < bestError - 0.2) {
      bestError = fabs(error); lastProgress = now;
    }
    if (now - lastProgress >= 1500) {
      state = failed; reason = "no_turning_progress"; return 0;
    }
    double power = fabs(error) * 0.8;
    if (power < 8) power = 8;
    if (power > maximum) power = maximum;
    return (error > 0 ? 1 : -1) * (int)(power + 0.5);
  }
};

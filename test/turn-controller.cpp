#include "../turn-controller.h"
#include <cassert>
#include <cstring>
#include <cstdio>
static void simulate(double angle, bool absolute, double rotation, double heading) {
  IQTurnController turn;
  turn.start(7,rotation,heading,angle,absolute,35,1,30000,0);
  for(int t=0;t<=30000 && turn.state==IQTurnController::running;t+=20) {
    const int power=turn.update(t,rotation,true);
    assert(abs(power)<=35);
    rotation+=power*0.02; // 1 degree/second per percent of power
  }
  assert(turn.state==IQTurnController::completed);
  assert(fabs(turn.target-rotation)<=1);
}
int main() {
  assert(fabs(IQTurnController::shortest(10-350)-20)<0.001);
  assert(fabs(IQTurnController::shortest(350-10)+20)<0.001);
  simulate(90,false,0,0);simulate(-90,false,0,0);
  simulate(450,false,0,0);simulate(10,true,350,350);simulate(350,true,10,10);
  IQTurnController t;
  t.start(1,0,0,90,false,100,1,10000,0);t.update(1501,0,true);
  assert(t.state==IQTurnController::failed && !strcmp(t.reason,"no_turning_progress"));
  t.start(2,0,0,90,false,35,1,100,0);t.update(101,1,true);
  assert(t.state==IQTurnController::failed && !strcmp(t.reason,"timeout"));
  t.start(3,0,0,90,false,35,1,10000,0);assert(t.update(20,0,false)==0);
  assert(t.state==IQTurnController::failed);
  t.start(4,0,0,90,false,3,1,10000,0);assert(t.update(20,0,true)==3);
  t.cancel();assert(t.state==IQTurnController::cancelled && t.update(40,0,true)==0);
  puts("Inertial controller: directions, multi-turn, heading wrap, settling, power cap, stall, timeout, sensor failure and cancellation passed.");
}

#pragma once
#include <math.h>
// Short-term inertial dead reckoning for uncommanded handling. Position is an estimate.
struct IQManualPosition {
 double q[4]={1,0,0,0},gravity[3]={0,0,0},velocity[2]={0,0},position[2]={0,0},last=0,quiet=0;
 bool ready=false;double frameHeading=0;unsigned long frameStart=0;
 void update(double t,const double accel[3],const double rate[3],double heading,bool commanded){
  if(!ready){for(int i=0;i<3;i++)gravity[i]=accel[i];frameHeading=heading;last=t;ready=true;return;}
  double dt=(t-last)/1000.0;last=t;if(dt<=0||dt>.1){velocity[0]=velocity[1]=0;return;}
  double w[3];for(int i=0;i<3;i++)w[i]=rate[i]*.017453292519943295;
  double dq[4]={-q[1]*w[0]-q[2]*w[1]-q[3]*w[2],q[0]*w[0]+q[2]*w[2]-q[3]*w[1],q[0]*w[1]+q[3]*w[0]-q[1]*w[2],q[0]*w[2]+q[1]*w[1]-q[2]*w[0]};
  double length=0;for(int i=0;i<4;i++){q[i]+=.5*dt*dq[i];length+=q[i]*q[i];}length=sqrt(length);if(length<.1)return;for(int i=0;i<4;i++)q[i]/=length;
  double x=q[1],y=q[2],z=q[3],v=q[0];double rotated[3]={
   (1-2*(y*y+z*z))*accel[0]+2*(x*y-z*v)*accel[1]+2*(x*z+y*v)*accel[2],
   2*(x*y+z*v)*accel[0]+(1-2*(x*x+z*z))*accel[1]+2*(y*z-x*v)*accel[2],
   2*(x*z-y*v)*accel[0]+2*(y*z+x*v)*accel[1]+(1-2*(x*x+y*y))*accel[2]};
  double linear[2]={(rotated[0]-gravity[0])*9.80665,(rotated[1]-gravity[1])*9.80665};
  if(commanded){velocity[0]=velocity[1]=0;quiet=0;return;}
  double mag=hypot(linear[0],linear[1]);if(mag>12){velocity[0]=velocity[1]=0;return;}
  double gyro=hypot(hypot(rate[0],rate[1]),rate[2]),g=sqrt(gravity[0]*gravity[0]+gravity[1]*gravity[1]+gravity[2]*gravity[2]),a=sqrt(accel[0]*accel[0]+accel[1]*accel[1]+accel[2]*accel[2]);
  if(gyro<.7&&fabs(a-g)<.015&&mag<.25){quiet+=dt;if(quiet>1.25){velocity[0]=velocity[1]=0;for(int i=0;i<3;i++)gravity[i]+=.01*(rotated[i]-gravity[i]);return;}}else quiet=0;
  for(int i=0;i<2;i++){double next=velocity[i]+linear[i]*dt;if(next>2)next=2;if(next< -2)next=-2;position[i]+=.5*(velocity[i]+next)*dt;velocity[i]=next;}
 }
};

import fs from 'node:fs';
import {cppLogo} from './logo.mjs';
import {configId,configSchema} from './config.mjs';
export function firmware(config){
 config=configSchema.parse(config);
 const cls={motor:'motor',pneumatic:'pneumatic',distance:'distance',optical:'optical',bumper:'bumper',touchled:'touchled',sonar:'sonar',color:'colorsensor',gyro:'gyro'};
 const values={motor:'"position_deg":%.2f,"velocity_pct":%.2f',distance:'"distance_mm":%.2f',optical:'"hue_deg":%.2f,"brightness_pct":%.2f',bumper:'"pressed":%d',touchled:'"pressed":%d',sonar:'"distance_mm":%.2f',color:'"hue_deg":%.2f',gyro:'"rotation_deg":%.2f',pneumatic:'"pump_requested":%d'};
 const args={motor:p=>`d${p}.position(degrees),d${p}.velocity(pct)`,distance:p=>`d${p}.objectDistance(mm)`,optical:p=>`d${p}.hue(),d${p}.brightness()`,bumper:p=>`(int)d${p}.pressing()`,touchled:p=>`(int)d${p}.pressing()`,sonar:p=>`d${p}.distance(mm)`,color:p=>`(double)d${p}.hue()`,gyro:p=>`d${p}.rotation(degrees)`,pneumatic:p=>`pumpEnd[${p}]!=0`};
 const each=(type,fn)=>config.map((t,i)=>t===type?fn(i+1):'').join('\n');
 const stops=each('motor',p=>`d${p}.stop(brake); motorEnd[${p}]=0;`)+each('pneumatic',p=>`d${p}.pumpOff(); pumpEnd[${p}]=0;`);
 const telemetry=config.map((t,i)=>{const p=i+1;if(t==='none')return '';return `append(snap,used,"%s{\\"port\\":${p},\\"type\\":\\"${t}\\",\\"installed\\":%s,${values[t].replaceAll('"','\\"')}}", comma?",":"", d${p}.installed()?"true":"false",${args[t](p)}); comma=true;`;}).join('\n');
 return `${fs.readFileSync(new URL('./turn-controller.h',import.meta.url),'utf8').replace('#pragma once','')}\n${fs.readFileSync(new URL('./manual-position.h',import.meta.url),'utf8').replace('#pragma once','')}\n#include "vex.h"
#include <stdio.h>
#include <string.h>
#include <stdarg.h>
using namespace vex;
brain Brain;
${cppLogo()}
inertial Imu;
${config.map((t,i)=>t==='none'?'':`${cls[t]} d${i+1}(PORT${i+1});`).join('\n')}
mutex guard;
bool armed=false;
double lastBeat=0, motorEnd[13]={0},pumpEnd[13]={0};
double now(){return Brain.Timer.time(msec);}
IQTurnController Turn;
IQManualPosition ManualPosition;
unsigned long manualMotionCount=0;double accelBase[3]={0,0,0},lastMotorMotion=0;bool accelReady=false,handlingLatch=false;int handlingTicks=0,quietTicks=0;
void sampleHandling(double t){if(!Imu.installed()||Imu.isCalibrating())return;double a[3]={Imu.acceleration(axisType::xaxis),Imu.acceleration(axisType::yaxis),Imu.acceleration(axisType::zaxis)};
bool commanded=Turn.state==IQTurnController::running;for(int p=1;p<=12;p++)if(motorEnd[p]!=0)commanded=true;if(commanded)lastMotorMotion=t;
double rate[3]={Imu.gyroRate(axisType::xaxis,velocityUnits::dps),Imu.gyroRate(axisType::yaxis,velocityUnits::dps),Imu.gyroRate(axisType::zaxis,velocityUnits::dps)};if(!ManualPosition.ready)ManualPosition.frameStart=(unsigned long)timer::system();ManualPosition.update(t,a,rate,Imu.heading(),commanded||t-lastMotorMotion<350);
if(!accelReady){for(int i=0;i<3;i++)accelBase[i]=a[i];accelReady=true;return;}double change=0;for(int i=0;i<3;i++){double d=a[i]-accelBase[i];change+=d*d;accelBase[i]+=.015*d;}
if(commanded||t-lastMotorMotion<350){handlingTicks=0;quietTicks=0;return;}
if(change>.0144){quietTicks=0;if(++handlingTicks>=3&&!handlingLatch){manualMotionCount++;handlingLatch=true;}}else{handlingTicks=0;if(++quietTicks>25)handlingLatch=false;}}

int drivePorts[12]={0},driveLeftCount=0,driveCount=0;
bool imuCalibrated=false,imuCalibrating=false;
double calibrationStart=0;
bool validMotor(int p){switch(p){${each('motor',p=>`case ${p}:return d${p}.installed();`)}default:return false;}}
void startMotor(int p,int speed,double deadline){switch(p){${each('motor',p=>`case ${p}:if(speed==0){d${p}.stop(brake);motorEnd[${p}]=0;}else{d${p}.spin(forward,speed,pct);motorEnd[${p}]=deadline;}break;`)}}}
void stopDrive(){for(int i=0;i<driveCount;i++)startMotor(abs(drivePorts[i]),0,0);}
void halt(){Turn.cancel();armed=false; ${stops} }
int watchdog(){while(true){guard.lock();double t=now();if(armed && (t-lastBeat>1200 || Brain.buttonCheck.pressing()))halt();
${each('motor',p=>`if(motorEnd[${p}]>0&&t>=motorEnd[${p}]){d${p}.stop(brake);motorEnd[${p}]=0;}`)}
${each('pneumatic',p=>`if(pumpEnd[${p}]>0&&t>=pumpEnd[${p}]){d${p}.pumpOff();pumpEnd[${p}]=0;}`)}
if(imuCalibrating){if(t-calibrationStart>10000){imuCalibrating=false;imuCalibrated=false;}else if(t-calibrationStart>500&&!Imu.isCalibrating()){imuCalibrating=false;imuCalibrated=Imu.installed();}}
if(Turn.state==IQTurnController::running){bool motorsReady=true;for(int i=0;i<driveCount;i++)if(!validMotor(abs(drivePorts[i])))motorsReady=false;int power=Turn.update(t,Imu.rotation(),Imu.installed()&&imuCalibrated&&!imuCalibrating&&!Imu.isCalibrating()&&motorsReady);for(int i=0;i<driveCount;i++){int signedPower=i<driveLeftCount?power:-power;if(drivePorts[i]<0)signedPower=-signedPower;startMotor(abs(drivePorts[i]),signedPower,-1);}if(Turn.state==IQTurnController::failed)halt();}
sampleHandling(t);guard.unlock();wait(20,msec);}return 0;}
char snap[4096];
void append(char* buffer,int &used,const char* format,...){if(used>=4095)return;va_list args;va_start(args,format);int n=vsnprintf(buffer+used,4096-used,format,args);va_end(args);if(n>0){used+=n;if(used>4095)used=4095;}}
void snapshot(long id){int used=0;append(snap,used,"\\036IQMCP {\\"id\\":%ld,\\"ok\\":true,\\"configId\\":\\"${configId(config)}\\",\\"telemetry_protocol\\":1,\\"armed\\":%s,\\"battery_pct\\":%u,\\"battery_volts\\":%.2f,\\"heading_deg\\":%.2f,\\"sensors\\":[",id,armed?"true":"false",(unsigned)Brain.Battery.capacity(),Brain.Battery.voltage(),Imu.heading());bool comma=false;
${telemetry}
append(snap,used,"],\\"acceleration_g\\":[%.3f,%.3f,%.3f],\\"manual_motion_count\\":%lu,\\"brain_time_ms\\":%lu,\\"manual_position_m\\":[%.5f,%.5f],\\"manual_frame_heading_deg\\":%.3f,\\"manual_frame_start_ms\\":%lu",Imu.acceleration(axisType::xaxis),Imu.acceleration(axisType::yaxis),Imu.acceleration(axisType::zaxis),manualMotionCount,(unsigned long)timer::system(),ManualPosition.position[0],ManualPosition.position[1],ManualPosition.frameHeading,ManualPosition.frameStart);
append(snap,used,",\\"inertial\\":{\\"installed\\":%s,\\"calibrating\\":%s,\\"calibrated\\":%s,\\"rotation_deg\\":%.2f,\\"turn\\":{\\"id\\":%ld,\\"status\\":\\"%s\\",\\"target_rotation_deg\\":%.2f,\\"error_deg\\":%.2f,\\"reason\\":\\"%s\\"}}}\\n",Imu.installed()?"true":"false",(imuCalibrating||Imu.isCalibrating())?"true":"false",imuCalibrated?"true":"false",Imu.rotation(),Turn.id,Turn.status(),Turn.target,Turn.error,Turn.reason);printf("%s",snap);}
void movementSnapshot(long id,bool ok){int used=0;bool comma=false;append(snap,used,"\\036IQMCP {\\"id\\":%ld,\\"ok\\":%s,\\"armed\\":%s,\\"heading_deg\\":%.2f,\\"brain_time_ms\\":%lu,\\"encoder_deg\\":[",id,ok?"true":"false",armed?"true":"false",Imu.heading(),(unsigned long)timer::system());
${each('motor',p=>`append(snap,used,"%s[${p},%.2f]",comma?",":"",d${p}.position(deg));comma=true;`)}
append(snap,used,"],\\"acceleration_g\\":[%.3f,%.3f,%.3f]}\\n",Imu.acceleration(axisType::xaxis),Imu.acceleration(axisType::yaxis),Imu.acceleration(axisType::zaxis));printf("%s",snap);}
int main(){setvbuf(stdout,NULL,_IONBF,0);setvbuf(stdin,NULL,_IONBF,0);halt();showOpenAILogo();thread safety(watchdog);char line[160];
while(fgets(line,sizeof(line),stdin)){
// Discard oversized frames rather than executing a truncated command.
if(!strchr(line,'\\n')){int c;while((c=getchar())!='\\n'&&c!=EOF){}continue;}
long id=0;int op=0,p=0,a=0,b=0,n=0;if(sscanf(line,"%ld %d %d %d %d %n",&id,&op,&p,&a,&b,&n)<5)continue;
guard.lock();bool ok=true;
if(op==0){if(armed)lastBeat=now();guard.unlock();continue;}
if(op==1){if(imuCalibrating||Imu.isCalibrating())ok=false;else{halt();armed=true;lastBeat=now();}}
else if(op==2)halt();
else if(op==3){snapshot(id);guard.unlock();continue;}
else if(op==11){halt();imuCalibrated=false;imuCalibrating=true;calibrationStart=now();Imu.calibrate();}
else if(!armed)ok=false;
else if((op==4||op==9||op==10)&&Turn.state==IQTurnController::running)ok=false;
else if((op==4||op==9||op==10)&&(imuCalibrating||Imu.isCalibrating()))ok=false;
else if(op==4 && a>=-100 && a<=100 && (b==-1 || b>=1)){switch(p){${each('motor',p=>`case ${p}:if(!d${p}.installed()){ok=false;break;}startMotor(${p},a,b==-1?-1:now()+b);break;`)}default:ok=false;}}
else if(op==5 && (a==1||a==2) && (b==0||b==1)){switch(p){${each('pneumatic',p=>`case ${p}:if(!d${p}.installed()){ok=false;break;}if(b)d${p}.extend(a==1?cylinder1:cylinder2);else d${p}.retract(a==1?cylinder1:cylinder2);break;`)}default:ok=false;}}
else if(op==6 && a>=-1){switch(p){${each('pneumatic',p=>`case ${p}:if(!d${p}.installed()){ok=false;break;}if(a){d${p}.pumpOn();pumpEnd[${p}]=a==-1?-1:now()+a;}else{d${p}.pumpOff();pumpEnd[${p}]=0;}break;`)}default:ok=false;}}
else if(op==7){char text[41]={0};int j=0;for(int k=n;line[k]&&line[k]!='\\n'&&line[k]!='\\r'&&j<40;k++)if(line[k]>=32&&line[k]<=126)text[j++]=line[k];Brain.Screen.clearScreen();Brain.Screen.setCursor(1,1);Brain.Screen.print("%s",text);}
else if(op==8)Brain.playSound(soundType::siren);
else if(op==9 && (p==-1 || p>=1) && a>=2 && a<=12){int ports[12],speeds[12];char* cursor=line+n;for(int i=0;i<a;i++){int used=0;if(sscanf(cursor,"%d %d %n",&ports[i],&speeds[i],&used)!=2 || used<=0){ok=false;break;}cursor+=used;if(!validMotor(ports[i])||speeds[i]<-100||speeds[i]>100)ok=false;for(int j=0;j<i;j++)if(ports[j]==ports[i])ok=false;}if(ok){double deadline=p==-1?-1:now()+p;for(int i=0;i<a;i++)startMotor(ports[i],speeds[i],deadline);}}
else if(op==10 && (p==0||p==1) && b>=1 && b<=100){int timeout=0,tolerance=0,left=0,right=0,used=0;char* cursor=line+n;int selected[12]={0};if(sscanf(cursor,"%d %d %d %d %n",&timeout,&tolerance,&left,&right,&used)!=4||used<=0||timeout<1||tolerance<10||tolerance>1000||left<1||right<1||left+right>12||!Imu.installed()||!imuCalibrated||imuCalibrating||Imu.isCalibrating()||(p==1&&(a<0||a>=36000)))ok=false;
if(ok){cursor+=used;for(int i=0;i<left+right;i++){used=0;if(sscanf(cursor,"%d %n",&selected[i],&used)!=1||used<=0){ok=false;break;}cursor+=used;if(selected[i]<-12||selected[i]>12||selected[i]==0||!validMotor(abs(selected[i]))){ok=false;break;}for(int j=0;j<i;j++)if(abs(selected[i])==abs(selected[j]))ok=false;}}
if(ok){stopDrive();driveCount=left+right;driveLeftCount=left;for(int i=0;i<driveCount;i++){drivePorts[i]=selected[i];startMotor(abs(selected[i]),0,0);}Turn.start(id,Imu.rotation(),Imu.heading(),a/100.0,p==1,b,tolerance/100.0,timeout,now());}}
else ok=false;
if(op==4||op==9)movementSnapshot(id,ok);else printf("\\036IQMCP {\\"id\\":%ld,\\"ok\\":%s,\\"armed\\":%s,\\"heading_deg\\":%.2f,\\"manual_motion_count\\":%lu,\\"brain_time_ms\\":%lu,\\"manual_position_m\\":[%.5f,%.5f],\\"manual_frame_heading_deg\\":%.3f,\\"manual_frame_start_ms\\":%lu}\\n",id,ok?"true":"false",armed?"true":"false",Imu.heading(),manualMotionCount,(unsigned long)timer::system(),ManualPosition.position[0],ManualPosition.position[1],ManualPosition.frameHeading,ManualPosition.frameStart);guard.unlock();}
halt();return 0;}
`;
}

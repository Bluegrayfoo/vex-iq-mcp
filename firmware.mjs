import {configId,configSchema} from './config.mjs';
export function firmware(config){
 config=configSchema.parse(config);
 const cls={motor:'motor',pneumatic:'pneumatic',distance:'distance',optical:'optical',bumper:'bumper',touchled:'touchled',sonar:'sonar',color:'colorsensor',gyro:'gyro'};
 const values={motor:'"position_deg":%.2f,"velocity_pct":%.2f',distance:'"distance_mm":%.2f',optical:'"hue_deg":%.2f,"brightness_pct":%.2f',bumper:'"pressed":%d',touchled:'"pressed":%d',sonar:'"distance_mm":%.2f',color:'"hue_deg":%.2f',gyro:'"rotation_deg":%.2f',pneumatic:'"pump_requested":%d'};
 const args={motor:p=>`d${p}.position(degrees),d${p}.velocity(pct)`,distance:p=>`d${p}.objectDistance(mm)`,optical:p=>`d${p}.hue(),d${p}.brightness()`,bumper:p=>`(int)d${p}.pressing()`,touchled:p=>`(int)d${p}.pressing()`,sonar:p=>`d${p}.distance(mm)`,color:p=>`(double)d${p}.hue()`,gyro:p=>`d${p}.rotation(degrees)`,pneumatic:p=>`pumpEnd[${p}]!=0`};
 const each=(type,fn)=>config.map((t,i)=>t===type?fn(i+1):'').join('\n');
 const stops=each('motor',p=>`d${p}.stop(brake); motorEnd[${p}]=0;`)+each('pneumatic',p=>`d${p}.pumpOff(); pumpEnd[${p}]=0;`);
 const telemetry=config.map((t,i)=>{const p=i+1;if(t==='none')return '';return `printf("%s{\\"port\\":${p},\\"type\\":\\"${t}\\",\\"installed\\":%s,${values[t].replaceAll('"','\\"')}}", comma?",":"", d${p}.installed()?"true":"false",${args[t](p)}); comma=true;`;}).join('\n');
 return `#include "vex.h"
#include <stdio.h>
#include <string.h>
using namespace vex;
brain Brain;
inertial Imu;
${config.map((t,i)=>t==='none'?'':`${cls[t]} d${i+1}(PORT${i+1});`).join('\n')}
mutex guard;
bool armed=false;
double lastBeat=0, motorEnd[13]={0},pumpEnd[13]={0};
double now(){return Brain.Timer.time(msec);}
bool validMotor(int p){switch(p){${each('motor',p=>`case ${p}:return d${p}.installed();`)}default:return false;}}
void startMotor(int p,int speed,double deadline){switch(p){${each('motor',p=>`case ${p}:if(speed==0){d${p}.stop(brake);motorEnd[${p}]=0;}else{d${p}.spin(forward,speed,pct);motorEnd[${p}]=deadline;}break;`)}}}
void halt(){armed=false; ${stops} }
int watchdog(){while(true){guard.lock();double t=now();if(armed && (t-lastBeat>1200 || Brain.buttonCheck.pressing()))halt();
${each('motor',p=>`if(motorEnd[${p}]>0&&t>=motorEnd[${p}]){d${p}.stop(brake);motorEnd[${p}]=0;}`)}
${each('pneumatic',p=>`if(pumpEnd[${p}]>0&&t>=pumpEnd[${p}]){d${p}.pumpOff();pumpEnd[${p}]=0;}`)}
guard.unlock();wait(20,msec);}return 0;}
void snapshot(long id){printf("{\\"id\\":%ld,\\"ok\\":true,\\"configId\\":\\"${configId(config)}\\",\\"armed\\":%s,\\"battery_pct\\":%u,\\"battery_volts\\":%.2f,\\"heading_deg\\":%.2f,\\"sensors\\":[",id,armed?"true":"false",(unsigned)Brain.Battery.capacity(),Brain.Battery.voltage(),Imu.heading());bool comma=false;
${telemetry}
printf("]}\\n");}
int main(){setvbuf(stdout,NULL,_IONBF,0);setvbuf(stdin,NULL,_IONBF,0);halt();Brain.Screen.print("IQ MCP - DISARMED");thread safety(watchdog);char line[160];
while(fgets(line,sizeof(line),stdin)){
// Discard oversized frames rather than executing a truncated command.
if(!strchr(line,'\\n')){int c;while((c=getchar())!='\\n'&&c!=EOF){}continue;}
long id=0;int op=0,p=0,a=0,b=0,n=0;if(sscanf(line,"%ld %d %d %d %d %n",&id,&op,&p,&a,&b,&n)<5)continue;
guard.lock();bool ok=true;
if(op==0){if(armed)lastBeat=now();guard.unlock();continue;}
if(op==1){halt();armed=true;lastBeat=now();}
else if(op==2)halt();
else if(op==3){snapshot(id);guard.unlock();continue;}
else if(!armed)ok=false;
else if(op==4 && a>=-100 && a<=100 && (b==-1 || b>=1)){switch(p){${each('motor',p=>`case ${p}:if(!d${p}.installed()){ok=false;break;}startMotor(${p},a,b==-1?-1:now()+b);break;`)}default:ok=false;}}
else if(op==5 && (a==1||a==2) && (b==0||b==1)){switch(p){${each('pneumatic',p=>`case ${p}:if(!d${p}.installed()){ok=false;break;}if(b)d${p}.extend(a==1?cylinder1:cylinder2);else d${p}.retract(a==1?cylinder1:cylinder2);break;`)}default:ok=false;}}
else if(op==6 && a>=-1){switch(p){${each('pneumatic',p=>`case ${p}:if(!d${p}.installed()){ok=false;break;}if(a){d${p}.pumpOn();pumpEnd[${p}]=a==-1?-1:now()+a;}else{d${p}.pumpOff();pumpEnd[${p}]=0;}break;`)}default:ok=false;}}
else if(op==7){char text[41]={0};int j=0;for(int k=n;line[k]&&line[k]!='\\n'&&line[k]!='\\r'&&j<40;k++)if(line[k]>=32&&line[k]<=126)text[j++]=line[k];Brain.Screen.clearScreen();Brain.Screen.setCursor(1,1);Brain.Screen.print("%s",text);}
else if(op==8)Brain.playSound(soundType::siren);
else if(op==9 && (p==-1 || p>=1) && a>=2 && a<=12){int ports[12],speeds[12];char* cursor=line+n;for(int i=0;i<a;i++){int used=0;if(sscanf(cursor,"%d %d %n",&ports[i],&speeds[i],&used)!=2 || used<=0){ok=false;break;}cursor+=used;if(!validMotor(ports[i])||speeds[i]<-100||speeds[i]>100)ok=false;for(int j=0;j<i;j++)if(ports[j]==ports[i])ok=false;}if(ok){double deadline=p==-1?-1:now()+p;for(int i=0;i<a;i++)startMotor(ports[i],speeds[i],deadline);}}
else ok=false;
printf("{\\"id\\":%ld,\\"ok\\":%s,\\"armed\\":%s}\\n",id,ok?"true":"false",armed?"true":"false");guard.unlock();}
halt();return 0;}
`;
}

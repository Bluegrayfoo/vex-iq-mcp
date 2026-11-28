import {z} from 'zod';
import {createHash} from 'node:crypto';
export const types=['none','motor','pneumatic','distance','optical','bumper','touchled','sonar','color','gyro'];
export const configSchema=z.array(z.enum(types)).length(12);
export const configId=(c,runtime='cpp')=>createHash('sha256').update(JSON.stringify({protocol:runtime==='python'?'python-1':5,ports:c})).digest('hex').slice(0,12);
export const port=z.number().int().min(1).max(12);
export const speed=z.number().int().min(-100).max(100);
// IQ firmware represents durations as signed 32-bit milliseconds. Null is continuous.
export const duration=z.number().int().min(1).max(2147483647).nullable().default(null);
export const pumpDuration=z.number().int().min(0).max(2147483647).nullable().default(null);
export const motorsSchema=z.array(z.object({port,speed}).strict()).min(2).max(12).refine(items=>new Set(items.map(m=>m.port)).size===items.length,'Each motor port must be unique');
const driveMotor=z.object({port,reversed:z.boolean().default(false)}).strict();
export const driveSchema=z.object({left:z.array(driveMotor).max(11),right:z.array(driveMotor).max(11)}).strict().refine(d=>{const all=[...d.left,...d.right];return all.length<=12&&new Set(all.map(m=>m.port)).size===all.length;},'Each drivetrain motor must appear on exactly one side.');
export const turnOptions={max_speed:z.number().int().min(1).max(100).default(35),tolerance_deg:z.number().min(0.1).max(10).default(1),timeout_ms:z.number().int().min(1).max(2147483647).default(10000)};
export const turnSchema=z.object({action:z.literal('turn'),mode:z.enum(['by','heading']),degrees:z.number().min(-21474836).max(21474836),...turnOptions}).strict().refine(t=>t.mode!=='heading'||(t.degrees>=0&&t.degrees<360),'Heading must be in [0, 360).');
export const commandSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('read')}).strict(),
 z.object({action:z.literal('stop')}).strict(),
 z.object({action:z.literal('motor'),port,speed,duration_ms:duration}).strict(),
 z.object({action:z.literal('motors'),motors:motorsSchema,duration_ms:duration}).strict(),
 z.object({action:z.literal('pneumatic'),port,cylinder:z.number().int().min(1).max(2),extend:z.boolean()}).strict(),
 z.object({action:z.literal('pump'),port,duration_ms:pumpDuration}).strict(),
 z.object({action:z.literal('screen'),text:z.string().regex(/^[ -~]{1,40}$/)}).strict(),
 z.object({action:z.literal('sound')}).strict(),
 z.object({action:z.literal('calibrate')}).strict(),
 z.object({action:z.literal('turn'),mode:z.enum(['by','heading']),degrees:z.number().min(-21474836).max(21474836),...turnOptions}).strict()
]);
export const sequenceStepSchema=z.union([commandSchema,z.object({action:z.literal('wait'),duration_ms:z.number().int().min(1).max(2147483647)}).strict()]).refine(s=>!['stop','calibrate'].includes(s.action),'Emergency stop/calibration are separate tools that disarm and cancel sequences.');
export const sequenceStepsSchema=z.array(sequenceStepSchema).min(1);
export function wire(c,drive){switch(c.action){
 case 'read':return '3 0 0 0'; case 'stop':return '2 0 0 0';
 case 'motor':return `4 ${c.port} ${c.speed} ${c.duration_ms??-1}`;
 case 'motors':return `9 ${c.duration_ms??-1} ${c.motors.length} 0 ${c.motors.map(m=>`${m.port} ${m.speed}`).join(' ')}`;
 case 'pneumatic':return `5 ${c.port} ${c.cylinder} ${+c.extend}`;
 case 'pump':return `6 ${c.port} ${c.duration_ms??-1} 0`;
 case 'screen':return `7 0 0 0 ${c.text}`;case 'sound':return '8 0 0 0';
 case 'calibrate':return '11 0 0 0';
 case 'turn':return `10 ${c.mode==='heading'?1:0} ${Math.round(c.degrees*100)} ${c.max_speed} ${c.timeout_ms} ${Math.round(c.tolerance_deg*100)} ${drive.left.length} ${drive.right.length} ${[...drive.left,...drive.right].map(m=>m.reversed?-m.port:m.port).join(' ')}`;
}}

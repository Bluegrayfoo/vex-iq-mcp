import {z} from 'zod';
import {createHash} from 'node:crypto';
export const types=['none','motor','pneumatic','distance','optical','bumper','touchled','sonar','color','gyro'];
export const configSchema=z.array(z.enum(types)).length(12);
export const configId=c=>createHash('sha256').update(JSON.stringify({protocol:3,ports:c})).digest('hex').slice(0,12);
export const port=z.number().int().min(1).max(12);
export const speed=z.number().int().min(-100).max(100);
// IQ firmware represents durations as signed 32-bit milliseconds. Null is continuous.
export const duration=z.number().int().min(1).max(2147483647).nullable().default(null);
export const pumpDuration=z.number().int().min(0).max(2147483647).nullable().default(null);
export const motorsSchema=z.array(z.object({port,speed}).strict()).min(2).max(12).refine(items=>new Set(items.map(m=>m.port)).size===items.length,'Each motor port must be unique');
export const commandSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('read')}).strict(),
 z.object({action:z.literal('stop')}).strict(),
 z.object({action:z.literal('motor'),port,speed,duration_ms:duration}).strict(),
 z.object({action:z.literal('motors'),motors:motorsSchema,duration_ms:duration}).strict(),
 z.object({action:z.literal('pneumatic'),port,cylinder:z.number().int().min(1).max(2),extend:z.boolean()}).strict(),
 z.object({action:z.literal('pump'),port,duration_ms:pumpDuration}).strict(),
 z.object({action:z.literal('screen'),text:z.string().regex(/^[ -~]{1,40}$/)}).strict(),
 z.object({action:z.literal('sound')}).strict()
]);
export const sequenceStepSchema=z.union([commandSchema,z.object({action:z.literal('wait'),duration_ms:z.number().int().min(1).max(2147483647)}).strict()]).refine(s=>s.action!=='stop','Emergency stop is a separate tool that cancels the sequence. Use motor speed 0 or pump duration 0 for routine stops.');
export const sequenceStepsSchema=z.array(sequenceStepSchema).min(1);
export function wire(c){switch(c.action){
 case 'read':return '3 0 0 0'; case 'stop':return '2 0 0 0';
 case 'motor':return `4 ${c.port} ${c.speed} ${c.duration_ms??-1}`;
 case 'motors':return `9 ${c.duration_ms??-1} ${c.motors.length} 0 ${c.motors.map(m=>`${m.port} ${m.speed}`).join(' ')}`;
 case 'pneumatic':return `5 ${c.port} ${c.cylinder} ${+c.extend}`;
 case 'pump':return `6 ${c.port} ${c.duration_ms??-1} 0`;
 case 'screen':return `7 0 0 0 ${c.text}`;case 'sound':return '8 0 0 0';
}}

import {z} from 'zod';
import {createHash} from 'node:crypto';
export const types=['none','motor','pneumatic','distance','optical','bumper','touchled','sonar','color','gyro'];
export const configSchema=z.array(z.enum(types)).length(12);
export const configId=c=>createHash('sha256').update(JSON.stringify({protocol:2,ports:c})).digest('hex').slice(0,12);
export const port=z.number().int().min(1).max(12);
export const motorsSchema=z.array(z.object({port,speed:z.number().int().min(-50).max(50)}).strict()).min(2).max(12).refine(items=>new Set(items.map(m=>m.port)).size===items.length,'Each motor port must be unique');
export const commandSchema=z.discriminatedUnion('action',[
 z.object({action:z.literal('read')}).strict(),
 z.object({action:z.literal('stop')}).strict(),
 z.object({action:z.literal('motor'),port,speed:z.number().int().min(-50).max(50),duration_ms:z.number().int().min(50).max(3000)}).strict(),
 z.object({action:z.literal('motors'),motors:motorsSchema,duration_ms:z.number().int().min(50).max(3000)}).strict(),
 z.object({action:z.literal('pneumatic'),port,cylinder:z.number().int().min(1).max(2),extend:z.boolean()}).strict(),
 z.object({action:z.literal('pump'),port,duration_ms:z.number().int().min(0).max(3000)}).strict(),
 z.object({action:z.literal('screen'),text:z.string().regex(/^[ -~]{1,40}$/)}).strict(),
 z.object({action:z.literal('sound')}).strict()
]);
export function wire(c){switch(c.action){
 case 'read':return '3 0 0 0'; case 'stop':return '2 0 0 0';
 case 'motor':return `4 ${c.port} ${c.speed} ${c.duration_ms}`;
 case 'motors':return `9 ${c.duration_ms} ${c.motors.length} 0 ${c.motors.map(m=>`${m.port} ${m.speed}`).join(' ')}`;
 case 'pneumatic':return `5 ${c.port} ${c.cylinder} ${+c.extend}`;
 case 'pump':return `6 ${c.port} ${c.duration_ms} 0`;
 case 'screen':return `7 0 0 0 ${c.text}`;case 'sound':return '8 0 0 0';
}}

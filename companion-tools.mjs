import {z} from 'zod';
export const expressionNames=['neutral','happy','curious','surprised','thinking','sleepy','sleeping','annoyed','sad','excited','scared','love','winking','low_battery','determined'];
const ms=z.number().int().min(0).max(3600000).default(0);
export const phoneSchemas={
 get_camera_frame:{resolution:z.enum(['320x240','640x480','1280x720','1920x1080']).default('640x480'),quality:z.number().min(.1).max(1).default(.8)},
 camera_status:{},set_camera:{enabled:z.boolean(),facing:z.enum(['user','environment']).default('environment'),fps:z.number().int().min(1).max(30).default(10)},
 set_expression:{expression:z.enum(expressionNames),intensity:z.number().min(0).max(1).default(1),duration_ms:ms,transition_ms:z.number().int().min(0).max(10000).default(200)},
 look_at:{x:z.number().min(-1).max(1),y:z.number().min(-1).max(1),duration_ms:ms},
 play_animation:{animation:z.enum(['blink','wink','laugh','celebrate']),repeat:z.number().int().min(1).max(100).default(1)},
 set_face_color:{color:z.string().regex(/^#[0-9a-fA-F]{6}$/),brightness:z.number().min(0).max(1).default(1)},set_face_mode:{mode:z.enum(['manual','automatic','sleeping'])},face_status:{},
 speak:{text:z.string().min(1).max(5000),voice:z.string().max(200).optional(),rate:z.number().min(.1).max(10).default(1),pitch:z.number().min(0).max(2).default(1),volume:z.number().min(0).max(1).default(1)},
 play_sound:{sound:z.enum(['beep','happy','sad','robot','alert']).default('robot'),volume:z.number().min(0).max(1).default(.5)},stop_audio:{},
 listen:{duration_ms:z.number().int().min(100).max(30000).default(3000)},audio_status:{},phone_status:{}
};
export function companionTools(add,phone){for(const [name,schema] of Object.entries(phoneSchemas))add(name,({get_camera_frame:'Capture a fresh JPEG from the paired iPhone camera. Camera must be enabled in Safari. Returns an MCP image and capture timestamp.',speak:'Speak through the paired iPhone. User must tap Enable speaker first. Returns queue acceptance, not completed speech.',listen:'Record microphone audio on the paired iPhone only after the user explicitly enables microphone recordings. Returns encoded audio; no transcription.',look_at:'Move the animated eyes. x and y are normalized from -1 to 1; positive x right, positive y down.',set_face_mode:'Set manual, automatic, or sleeping. Automatic reacts to robot sequence events.'})[name]||`iPhone companion: ${name}. Requires a paired phone with Safari open.`,schema,async a=>{const r=await phone.command(name,a);if(name==='get_camera_frame')return {content:[{type:'image',data:r.data,mimeType:r.mimeType},{type:'text',text:JSON.stringify({...r,data:undefined})}]};if(name==='listen')return {content:[{type:'audio',data:r.data,mimeType:r.mimeType}]};return r;},['get_camera_frame','camera_status','face_status','audio_status','phone_status'].includes(name));
 add('detect_objects','Local object recognition is not installed. Returns an explicit unavailable status; use get_camera_frame to inspect the image with the model.',{object_types:z.array(z.string()).default([])},()=>({supported:false,reason:'No local detection model installed. Use get_camera_frame for vision.'}),true);
}

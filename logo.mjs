import fs from 'node:fs';
export const brainLogo=JSON.parse(fs.readFileSync(new URL('./assets/openai-logo-runs.json',import.meta.url),'utf8'));
export function cppLogo(){const values=[...Buffer.from(brainLogo.runs_base64,'base64')];return `static const unsigned char iqLogoRuns[]={${values.join(',')}};
void showOpenAILogo(){Brain.Screen.clearScreen(black);Brain.Screen.setOrigin(0,0);Brain.Screen.setPenColor(white);Brain.Screen.setPenWidth(1);for(unsigned i=0;i<sizeof(iqLogoRuns);i+=3)Brain.Screen.drawLine(${brainLogo.x}+iqLogoRuns[i+1],${brainLogo.y}+iqLogoRuns[i],${brainLogo.x}+iqLogoRuns[i+2],${brainLogo.y}+iqLogoRuns[i]);}
`;}

export function cardinalVector(x,y){if(!x&&!y)return {x:0,y:0};return Math.abs(x)>Math.abs(y)?{x:Math.sign(x),y:0}:{x:0,y:Math.sign(y)};}
export function joystickVector(clientX,clientY,rect){const dx=clientX-rect.left-rect.width/2,dy=clientY-rect.top-rect.height/2;if(Math.hypot(dx,dy)<1)return {x:0,y:0};return cardinalVector(dx,dy);}
export function keyboardVector(keys){const x=(keys.has('d')||keys.has('ArrowRight')?1:0)-(keys.has('a')||keys.has('ArrowLeft')?1:0),y=(keys.has('s')||keys.has('ArrowDown')?1:0)-(keys.has('w')||keys.has('ArrowUp')?1:0);return cardinalVector(x,y);}

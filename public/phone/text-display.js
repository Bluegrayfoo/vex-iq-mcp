export function createTextDisplay(face,element,{schedule=setTimeout,cancel=clearTimeout}={}){
 let timer=null,state={text:'',visible:false,mode:'replace'};
 function clear(){if(timer!==null)cancel(timer);timer=null;state={text:'',visible:false,mode:'replace'};element.hidden=true;element.textContent='';face.style.visibility='';return {...state};}
 function show({text,duration_ms=0,font_size=52,color='#ffffff',background='#070d18',mode='replace'}){
  clear();if(!text)return {...state};
  state={text,visible:true,mode,duration_ms,font_size,color,background};element.textContent=text;element.hidden=false;element.style.fontSize=font_size+'px';element.style.color=color;element.style.background=mode==='replace'?background:'transparent';face.style.visibility=mode==='replace'?'hidden':'';
  if(duration_ms>0)timer=schedule(clear,duration_ms);return {...state};
 }
 return {show,clear,status:()=>({...state})};
}

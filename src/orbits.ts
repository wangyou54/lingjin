// Ray trace a textured sphere in orthographic projection. Cache its surface between frames.
const clamp=(v:number)=>Math.max(0,Math.min(1,v))
const lerp=(a:number,b:number,t:number)=>a+(b-a)*t
const rand=(i:number,j:number)=>{
 const n=Math.imul(i,1597334677)^Math.imul(j,3812015801)
 const m=Math.imul(n^(n>>>16),2246822507)
 return ((m^(m>>>13))>>>0)/4294967296
}
function noise(x:number,y:number){
 const i=Math.floor(x),j=Math.floor(y)
 let u=x-i,v=y-j;u*=u*(3-2*u);v*=v*(3-2*v)
 return lerp(lerp(rand(i,j),rand(i+1,j),u),lerp(rand(i,j+1),rand(i+1,j+1),u),v)
}
function fbm(x:number,y:number,k=6){
 let s=0,a=.54
 for(let i=0;i<k;i++){s+=a*noise(x,y);a*=.49;const t=x;x=1.67*x-y*1.29+31;y=t*1.29+1.67*y}
 return s
}
const surfaces=new Map<string,HTMLCanvasElement>()
export function surface(kind:string,dir:number){
 const key=kind+dir
 const cached=surfaces.get(key)
 if(cached)return cached
 const canvas=document.createElement('canvas')
 const n=kind==='sun'?350:kind==='rock'||kind==='red'?90:228
 canvas.width=canvas.height=n
 const ctx=canvas.getContext('2d')!,img=ctx.createImageData(n,n)
 const tints:Record<string,number[]>={earth:[45,152,255],ice:[72,236,255],rose:[220,142,255],saturn:[255,190,130],red:[255,121,65],rock:[186,205,236],sun:[255,169,52]}
 const tint=tints[kind]
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
   const x=(2*i+1)/n-1,y=(2*j+1)/n-1,z2=1-x*x-y*y
   if(z2<0)continue
   const z=Math.sqrt(z2),u=Math.atan2(x,z),v=Math.asin(y)
   const m=fbm(5*u+10,5*v),s=fbm(12*u+2*m,12*v+m)
   const turbulence=fbm(8*u-6*s,9*v+5*m)
   const py=v+.28*u+.034*(s-.5)+.055*Math.sin(3*u+4*v)
   const band=noise(.6*u,25*py)*.41+noise(3*u,70*py)*.22+noise(3*u,7*py)*.37
   const cloud=clamp((fbm(3*u+6*s+3,7*v+4*m)-.50)*6)
   const lum=Math.pow(Math.max(0,dir*.76*x-.51*y+.42*z),.69)
   const rim=Math.pow(1-z,2.3)
   const pos=(j*n+i)*4
   for(let c=0;c<3;c++){
     const channel=tint[c]
     let col=channel*(.35+m)+70*(s-.5)+70*(turbulence-.5)
     if(kind==='earth'){
       const land=clamp((m-.503)*17)
       col=lerp([14,89,204][c],[72,163,160][c],land)*(s+.5)+25*(turbulence-.5)
       col=lerp(col,264,cloud*(.6+.38*turbulence))
     }
     if(kind==='saturn'){
       col=lerp([149,68,26][c],[273,243,211][c],clamp(band*1.4-.12))+16*(s-.5)
     }
     if(kind==='ice'||kind==='rose'){
       col=lerp(kind==='ice'?[6,73,158][c]:[79,22,159][c],channel,clamp(m+band*.7-.27))
       col=lerp(col,278,clamp((turbulence+band*.4-.53)*2.7)*.8)
     }
     let val=col*(.088+lum*1.14)+channel*(.024+rim*.74)+87*rim*lum+(c+1)*2.6
     if(kind==='sun'){
       const fire=clamp((m+s+turbulence-1.21)*1.33+rand(i,j)*.19+.26*z+.51*rim)
       val=[255,92+168*fire,10+fire*fire*143][c]
     }
     img.data[pos+c]=val
   }
   img.data[pos+3]=clamp(z2*n/4)*255
 }
 ctx.putImageData(img,0,0)
 surfaces.set(key,canvas)
 return canvas
}

export function paintSun(c:CanvasRenderingContext2D,x:number,y:number,r:number,sun:HTMLCanvasElement){
 c.save();c.translate(x,y)
 c.globalCompositeOperation='lighter'
 const aura=c.createRadialGradient(0,0,0,0,0,r*3.45)
 ;['#ff8e00','#ff7818c9','#ff68133a','#ff6a100c','#ff880000'].forEach((a,i)=>aura.addColorStop([0,.28,.39,.68,1][i],a))
 c.fillStyle=aura;c.fillRect(-4*r,-4*r,r*8,r*8)
 for(let i=0;i<1100;i++){
    const a=i*2.4,h=r*(1.01+.3*rand(i,8)**2+.1*noise(i,7)),dx=Math.cos(a),dy=Math.sin(a)
    c.strokeStyle='rgba(255,118,34,'+(.14*rand(i,5))+')';c.lineWidth=.3+rand(i,3)
    c.beginPath();c.moveTo(dx*r*.99,dy*r*.99);c.lineTo(h*dx,h*dy);c.stroke()
 }
 for(let i=0;i<72;i++){
   const a=i*2.4,r1=r*(1+rand(i,3)*.32),b=a+.23*rand(i,9)
   c.lineWidth=rand(i,7);c.strokeStyle='rgba(255,136,48,.46)'
   c.beginPath();c.moveTo(r*Math.cos(a),r*Math.sin(a));c.quadraticCurveTo(r1*Math.cos(a),r1*Math.sin(a),r*Math.cos(b),r*Math.sin(b));c.stroke()
 }
 c.globalCompositeOperation='source-over'
 c.drawImage(sun,-r,-r,r*2,r*2)
 c.globalCompositeOperation='lighter'
 const flare=c.createRadialGradient(0,0,0,0,0,4*r)
 flare.addColorStop(0,'#ffb82e8a');flare.addColorStop(.4,'#ff854428');flare.addColorStop(1,'#ff882200')
 c.scale(1,.024);c.fillStyle=flare;c.fillRect(-4*r,-4*r,8*r,8*r)
 c.restore()
}
export function rings(c:CanvasRenderingContext2D,x:number,y:number,r:number,front:boolean){
 c.save();c.translate(x,y);c.rotate(-.34);c.scale(1,.265)
 for(let i=0;i<116;i++){
    const shade=rand(i,5)
    const a=i>98?.12:i>78&&i<86?.06:i<14?.26:.75
    c.strokeStyle='rgba(255,'+(159+shade*86)+','+(106+shade*125)+','+a*(.33+shade)+')'
    c.lineWidth=r*.0084
    c.beginPath();c.arc(0,0,r*(1.16+i*.0084),front?0:Math.PI,front?Math.PI:Math.PI*2);c.stroke()
 }
 c.restore()
}

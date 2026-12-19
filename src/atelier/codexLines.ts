export type Entry={line:number,values:string[]}
export type Kind='人物卡片'|'人物关系网'|'地图'
export type Point={x:number,y:number}
const headers:Record<Kind,string[]>={
 '人物卡片':['姓名','人物名','角色名'],
 '人物关系网':['人物甲','人物A','姓名A','角色A'],
 '地图':['地点名','地点名称','地点']
}
export function parseRows(kind:Kind,text=''):Entry[]{
 return text.split('\n').flatMap((s,line)=>{
  const clean=s.trim().replace(/^[-*+]\s+/,'').replace(/\*\*/g,'').replace(/^[|｜]|[|｜]$/g,'')
  if(!clean||/^[:|｜ \t-]+$/.test(clean))return []
  const values=clean.split(/[|｜]/).map(x=>x.trim())
  if(!values[0]||(headers[kind].includes(values[0])&&/^(身份|关系|介绍|简介|描述)$/.test(values[1]||'')))return []
  return [{line,values}]
 })
}
export function changeRow(text='',index:number,values?:string[]){
 const rows=text.split('\n')
 const format=(fields:string[])=>fields.map(s=>String(s??'').replace(/[|｜\r\n]+/g,' ').trim()).join(' | ')
 if(index<0&&values)return [text.trimEnd(),format(values)].filter(Boolean).join('\n')
 if(values)rows[index]=format(values)
 else rows.splice(index,1)
 return rows.join('\n')
}
const colors=['#bea5ff','#7ccfcb','#ffb999','#94baff','#f5a4c5','#a3dfa4','#e5d394']
export function tone(name:string){
 let n=0
 for(const c of name)n=(n*37+c.charCodeAt(0))%colors.length
 return colors[n]
}
// Coordinates are percentages of the map, so generated and imported maps share one layout.
export function position(entry:Entry):Point{
 const coordinate=(n:number,fallback:number)=>{
  const v=parseFloat(entry.values[n]||'')
  return Math.max(2,Math.min(98,Number.isFinite(v)?v:fallback))
 }
 const i=entry.line
 return {x:coordinate(2,18+(i*41+23)%67),y:coordinate(3,14+(i*53+32)%71)}
}

export type Release={id:number,version:string,title:string,notes:string,url:string,publishedAt:string}
export const params=new URLSearchParams(location.search)
export const desktop=params.get('desktop')==='1'
const format=/^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})$/
// The original 0.1.0 Windows build only sent ?desktop=1.
const reported=params.get('version')||navigator.userAgent.match(/xinggui-writer\/(\d+\.\d+\.\d+)/i)?.[1]||'0.1.0'
export const installed=desktop&&format.test(reported)?reported:''
export function newer(a:string,b:string){
 const x=a.split('.').map(Number),y=b.split('.').map(Number)
 return (x[0]-y[0]||x[1]-y[1]||x[2]-y[2])>0
}
export function showDownloads(){window.dispatchEvent(new Event('xinggui-downloads'))}

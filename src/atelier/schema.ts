import type {Book} from '../types'
export type AiTask={prompt:string,action?:string,chapterId?:string,note?:string,start?:number,end?:number,original?:string}
export type Chapter=Book['chapters'][number]
export type Page='overview'|'story'|'manuscript'|'codex'
export type Scene={id:string,title:string,body:string,chapterId:string,stage:string}
export type Edition={id:string,at:number,title:string,chapterId?:string,note?:string,content:string}
export type Session={agents:{id:string,name:string,role:string,color:string}[],rooms:Record<string,any[]>,archived:Chapter[],mapUrl:string,editions:Edition[],scenes:Scene[],backdrop?:string}

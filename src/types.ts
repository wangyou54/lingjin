export type Book = {
  id:string
  title:string
  author:string
  genre:string
  cover:string
  intro:string
  updatedAt:number
  chapters:{id:string,title:string,content:string}[]
  notes:Record<string,string>
  [key:string]:any
}
export type Style={name:string,genre:string,description:string,example:string, custom?:boolean}
export type RankBook = {title:string,author:string,cover:string,intro:string,genre:string,url:string}

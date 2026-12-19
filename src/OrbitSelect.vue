<script setup lang="ts">
import {computed,nextTick,ref,watch} from 'vue'
import {ChevronDown,Search,Check} from 'lucide-vue-next'
import {useFlyout} from './flyout'

type Value=string|number
type Choice={value:Value,label:string,hint?:string}
const props=defineProps<{
 modelValue?:Value, items:Choice[], label:string, placeholder?:string, id?:string,
 disabled?:boolean, editable?:boolean, required?:boolean, maxlength?:number, compact?:boolean
}>()
const emit=defineEmits<{'update:modelValue':[value:Value]}>()
const {anchor,panel,host,id,open,show,close}=useFlyout(props.compact?280:174,props.compact)
const query=ref(''),index=ref(-1),search=ref<HTMLInputElement>()
const picked=computed(()=>props.items.find(i=>i.value===props.modelValue))
const searchable=computed(()=>!props.editable&&props.items.length>=7)
const list=computed(()=>{
 const text=query.value.trim().toLowerCase()
 return text?props.items.filter(c=>(c.label+' '+(c.hint||'')).toLowerCase().includes(text)):props.items
})
const activeId=computed(()=>open.value&&index.value>=0?id+'-'+index.value:undefined)
function highlight(n:number){
 index.value=n
 nextTick(()=>panel.value?.querySelector('[data-active="true"]')?.scrollIntoView({block:'nearest'}))
}
watch(query,()=>highlight(props.editable?-1:list.value.length?0:-1))
watch(()=>props.disabled,v=>{if(v)close()})
async function begin(){
 if(open.value||props.disabled)return
 query.value=''
 await show()
 if(!open.value)return
 if(searchable.value)search.value?.focus({preventScroll:true})
 const current=list.value.findIndex(c=>c.value===props.modelValue)
 highlight(current>=0?current:props.editable||!list.value.length?-1:0)
}
function choose(item:Choice){
 emit('update:modelValue',item.value)
 close(true)
}
async function keys(e:KeyboardEvent){
 if(e.isComposing)return
 if(e.key==='Tab'){close(!!search.value);return}
 if(['ArrowDown','ArrowUp'].includes(e.key)){
  e.preventDefault()
  if(!open.value){await begin();return}
  const n=list.value.length
  if(n)highlight((index.value+(e.key==='ArrowDown'?1:-1)+n)%n)
 }else if(open.value&&e.key==='Enter'){
  e.preventDefault()
  const row=list.value[index.value]
  if(row)choose(row)
  else close(true)
 }else if(open.value&&!props.editable&&(e.key==='Home'||e.key==='End')){
  e.preventDefault();highlight(e.key==='Home'?0:list.value.length-1)
 }
}
async function type(e:Event){
 const text=(e.target as HTMLInputElement).value
 emit('update:modelValue',text)
 if(!open.value)await begin()
 query.value=text
}
</script>
<template>
 <span class="orbit-select" :class="{compact,expanded:open}">
  <input v-if="editable" :id="props.id" class="orbit-trigger" ref="anchor" autocomplete="off" role="combobox"
   :aria-label="label" :aria-expanded="open" :aria-controls="open?id:undefined" :aria-activedescendant="activeId" aria-autocomplete="list"
   :value="modelValue" :required="required" :disabled="disabled" :placeholder="placeholder" :maxlength="maxlength"
   @input="type" @click="open?close():begin()" @keydown="keys" />
  <button v-else :id="props.id" ref="anchor" class="orbit-trigger" type="button" role="combobox" :aria-label="label" :aria-expanded="open"
   :aria-controls="open?id:undefined" :aria-activedescendant="activeId" aria-haspopup="listbox" :disabled="disabled"
   @click.stop="open?close():begin()" @keydown="keys"><span>{{picked?.label||placeholder||modelValue||'请选择'}}</span></button>
  <ChevronDown :size="15" class="orbit-arrow"/>
 </span>
 <Teleport v-if="open" :to="host">
  <div popover="manual" ref="panel" class="orbit-fly orbit-choices" @click.stop @keydown="keys">
   <div v-if="searchable" class="orbit-search"><Search :size="15"/><input ref="search" v-model="query" :aria-label="'搜索'+label" :placeholder="'搜索'+label" :aria-controls="id" :aria-activedescendant="activeId" role="searchbox" autocomplete="off"></div>
   <div :id="id" role="listbox" :aria-label="label" class="orbit-list">
    <div v-for="(item,i) in list" :key="item.value" role="option" :id="id+'-'+i" :aria-selected="item.value===modelValue" :data-active="i===index"
     @pointermove="index=i" @mousedown.prevent @click="choose(item)">
     <span>{{item.label}}<small v-if="item.hint">{{item.hint}}</small></span><Check v-if="item.value===modelValue" :size="16"/>
    </div>
    <div v-if="!list.length" class="orbit-none">{{editable?'可直接填写新名称':'没有匹配的选项'}}</div>
   </div>
  </div>
 </Teleport>
</template>

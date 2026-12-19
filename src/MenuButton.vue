<script setup lang="ts">
import {useFlyout} from './flyout'
defineOptions({inheritAttrs:false})
const props=defineProps<{label:string,width?:number,left?:boolean}>()
const {anchor,panel,host,id,open,close,show}=useFlyout(props.width||220,!props.left)
function actions(){return [...(panel.value?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')||[])]}
async function toggle(key=''){
 if(open.value){close(true);return}
 await show()
 if(key)actions().at(key==='ArrowUp'?-1:0)?.focus()
}
function move(e:KeyboardEvent){
 const items=actions(),i=items.indexOf(document.activeElement as HTMLButtonElement)
 if(!items.length)return
 if(e.key==='Tab'){close(true);return}
 if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return
 e.preventDefault()
 const next=e.key==='Home'?0:e.key==='End'?items.length-1:(items.length+i+(e.key==='ArrowUp'?-1:1))%items.length
 items[next]?.focus()
}
</script>
<template>
 <button v-bind="$attrs" ref="anchor" type="button" :aria-expanded="open" :aria-label="label" :aria-controls="open?id:undefined"
 @click.stop="toggle($event.detail?'':'Enter')" @keydown.down.prevent="toggle('ArrowDown')" @keydown.up.prevent="toggle('ArrowUp')"><slot name="trigger" :open="open"/></button>
 <Teleport v-if="open" :to="host">
  <div ref="panel" :id="id" role="group" :aria-label="label" popover="manual" class="orbit-fly orbit-actions" @keydown="move" @click.stop="($event.target as Element).closest('button')&&close()">
   <slot/>
  </div>
 </Teleport>
</template>

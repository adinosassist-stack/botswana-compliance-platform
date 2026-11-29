import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync('public/js/delivery-reminders-manager.js','utf8');
function fixture(obstacles){
 const styles=new Map();
 const rect={left:700,top:500,width:44,height:44};
 const button={style:{setProperty:(k,v)=>styles.set(k,v),set visibility(v){styles.set('visibility',v)}},getBoundingClientRect:()=>rect};
 const context={window:{innerWidth:1280,innerHeight:768,getComputedStyle:()=>({visibility:'visible'})},byId:id=>obstacles[id],mobileBell:()=>false};
 vm.createContext(context);
 vm.runInContext(source.slice(source.indexOf('function positionBell('),source.indexOf('function enableBellDrag(')),context);
 return {styles,place:(x,y)=>context.positionBell(button,x,y)};
}
const node=r=>({hidden:false,getClientRects:()=>[r],getBoundingClientRect:()=>r});
test('bell avoids expanded Dock and pill together',()=>{
 const f=fixture({thebeAiDock:node({left:600,right:1280,top:100,bottom:768,width:680,height:668}),thebeAiDockPill:node({left:520,right:580,top:500,bottom:560,width:60,height:60})});
 const p=f.place(700,500);
 assert(p.x+44<=588,'Bell clears Dock by 12px');
 assert(p.x+44<=508||p.x>=592||p.y+44<=488||p.y>=572,'Bell also clears pill');
});
test('bell yields when no collision-free space remains and restores later',()=>{
 const obstacles={thebeAiDock:node({left:0,right:1280,top:0,bottom:768,width:1280,height:768})};
 const f=fixture(obstacles);f.place(700,500);
 assert.equal(f.styles.get('visibility'),'hidden');
 delete obstacles.thebeAiDock;f.place(700,500);
 assert.equal(f.styles.get('visibility'),'');
});
test('unchanged sheet state does not retrigger the body mutation observer',()=>{
 let open=false,mutations=0;
 const panel={hidden:false,style:{setProperty(){},removeProperty(){}},dataset:{},setAttribute(){}};
 const context={window:{innerWidth:390,innerHeight:800},document:{body:{classList:{contains:()=>open,toggle:(name,value)=>{open=value;mutations++}}}},byId:()=>panel,mobileBell:()=>true};
 vm.createContext(context);
 vm.runInContext(source.slice(source.indexOf('function syncReminderViewport('),source.indexOf('function clearBellCoordinates(')),context);
 context.syncReminderViewport();context.syncReminderViewport();
 assert.equal(mutations,1,'A settled sheet must not schedule another layout frame');
 panel.hidden=true;context.syncReminderViewport();context.syncReminderViewport();
 assert.equal(mutations,2,'Closing changes the body class exactly once');
});
test('desktop notification panel yields instead of covering a full-screen Dock',()=>{
 let closed=0;
 const panel={hidden:false,style:{setProperty(){},removeProperty(){}},dataset:{},setAttribute(){},getBoundingClientRect:()=>({width:390,height:500})};
 const bell={getBoundingClientRect:()=>({left:8,right:52,top:8,bottom:52})};
 const dock=node({left:0,right:1280,top:0,bottom:768,width:1280,height:768});
 const context={window:{innerWidth:1280,innerHeight:768},document:{body:{classList:{contains:()=>false,toggle(){}}}},byId:id=>id==='thebeDeliveryManagerPopup'?panel:id==='thebeDeliveryManagerBell'?bell:dock,mobileBell:()=>false,setPopupOpen:open=>{assert.equal(open,false);closed++}};
 vm.createContext(context);
 vm.runInContext(source.slice(source.indexOf('function syncReminderViewport('),source.indexOf('function clearBellCoordinates(')),context);
 context.syncReminderViewport();
 assert.equal(closed,1);
});

test('desktop positioning measures after releasing the legacy bottom anchor',()=>{
 const styles=new Map();
 let measured=false;
 const panel={hidden:false,style:{setProperty:(k,v)=>styles.set(k,v),removeProperty:k=>styles.delete(k)},dataset:{},setAttribute(){},getBoundingClientRect(){assert.equal(styles.get('bottom'),'auto');measured=true;return {width:440,height:359}}};
 const bell={getBoundingClientRect:()=>({left:1131,right:1266,top:315,bottom:359})};
 const context={window:{innerWidth:1280,innerHeight:375},document:{body:{classList:{contains:()=>false,toggle(){}}}},byId:id=>id==='thebeDeliveryManagerPopup'?panel:id==='thebeDeliveryManagerBell'?bell:null,mobileBell:()=>false};
 vm.createContext(context);
 vm.runInContext(source.slice(source.indexOf('function syncReminderViewport('),source.indexOf('function clearBellCoordinates(')),context);
 context.syncReminderViewport();
 assert(measured);
 assert(parseFloat(styles.get('left'))+440<=1131,'Position uses the final panel height to clear the bell');
});

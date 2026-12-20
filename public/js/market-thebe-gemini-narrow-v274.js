(()=>{
  "use strict";

  const RELEASE="20261013-market-thebe-gemini-parity-v275";
  const DOCK_ID="thebeAiDock";
  const GATE_ID="marketingGate";
  const OWNED_PROPS=["left","right","top","bottom","width","min-width","max-width","height","min-height","max-height","border-radius","box-sizing"];
  let frame=0;

  function setImportant(node,property,value){
    if(!node?.style)return;
    if(node.style.getPropertyValue(property)===value&&node.style.getPropertyPriority(property)==="important")return;
    node.style.setProperty(property,value,"important");
  }

  function clear(node,property){
    if(!node?.style?.getPropertyValue(property))return;
    node.style.removeProperty(property);
  }

  function geometry(viewportWidth,expanded=false){
    if(viewportWidth>=1200){
      if(expanded){
        return {
          width:560,
          minWidth:480,
          maxWidth:560,
          edge:16,
          laneGap:32,
          radius:24
        };
      }
      const width=Math.round(Math.max(360,Math.min(420,viewportWidth*0.28)));
      return {
        width,
        minWidth:width,
        maxWidth:width,
        edge:16,
        laneGap:32,
        radius:24
      };
    }
    if(viewportWidth>=1024){
      if(expanded){
        return {
          width:460,
          minWidth:400,
          maxWidth:460,
          edge:12,
          laneGap:24,
          radius:22
        };
      }
      const width=Math.round(Math.max(332,Math.min(360,viewportWidth*0.31)));
      return {
        width,
        minWidth:width,
        maxWidth:width,
        edge:12,
        laneGap:24,
        radius:22
      };
    }
    return null;
  }

  function dockIsVisible(dock){
    if(!dock||dock.hidden||dock.dataset.marketEdgeClosed==="1"||dock.getAttribute("aria-hidden")==="true")return false;
    const style=getComputedStyle(dock);
    if(style.display==="none"||style.visibility==="hidden"||style.contentVisibility==="hidden")return false;
    return true;
  }

  function releaseDesktopGeometry(dock,gate){
    if(dock){
      for(const property of OWNED_PROPS)clear(dock,property);
      delete dock.dataset.geminiNarrowV274;
      delete dock.dataset.geminiNarrowRelease;
      delete dock.dataset.geminiNarrowExpanded;
    }
    clear(gate,"padding-right");
  }

  function applyGeminiNarrowGeometry(){
    const dock=document.getElementById(DOCK_ID);
    const gate=document.getElementById(GATE_ID);
    if(!dock)return false;

    // Voice is an immersive viewport even when the text conversation was compact.
    const expanded=dock.dataset.expanded==="true"||document.body?.classList.contains("thebe-ai-expanded")||document.body?.classList.contains("thebe-voice-active");
    const size=geometry(window.innerWidth,expanded);
    if(dock.dataset.surface!=="public"||(!size&&!expanded)){
      releaseDesktopGeometry(dock,gate);
      return true;
    }

    dock.dataset.geminiNarrowV274="1";
    dock.dataset.geminiNarrowRelease=RELEASE;
    dock.dataset.geminiNarrowExpanded=expanded?"1":"0";
    // The public maximized Dock is a viewport mode, not a wider market sidebar.
    // The narrow geometry manager owns !important inline styles, so CSS alone
    // cannot override it. Explicitly release the marketing lane in this mode.
    if(expanded){
      setImportant(dock,"left","0px");
      setImportant(dock,"right","0px");
      setImportant(dock,"top","0px");
      setImportant(dock,"bottom","0px");
      setImportant(dock,"width","100vw");
      setImportant(dock,"min-width","0");
      setImportant(dock,"max-width","none");
      const fullHeight=window.innerWidth<1024&&dock.dataset.keyboard==="true"?"var(--thebe-visible-height,100dvh)":"100dvh";
      setImportant(dock,"height",fullHeight);
      setImportant(dock,"min-height","0");
      setImportant(dock,"max-height",fullHeight);
      setImportant(dock,"border-radius","0px");
      setImportant(dock,"box-sizing","border-box");
      setImportant(gate,"padding-right","0px");
      return true;
    }
    if(document.getElementById(GATE_ID)?.dataset.marketLandingApproved==="1"){
      const widthRequested=Number(dock.dataset.marketEdgeWidth);
      const available=Math.max(280,Math.min(560,window.innerWidth-620));
      const vw=window.innerWidth;
      const defaultWidth=vw>=1600?Math.max(334,Math.min(406,662-vw*.16)):
        vw>=1200?406:Math.max(344,Math.min(372,vw*.31+12));
      size.width=Math.round(Math.min(Number.isFinite(widthRequested)&&widthRequested>=280?widthRequested:defaultWidth,available));
      size.minWidth=size.width;size.maxWidth=size.width;
    }
    setImportant(dock,"left","auto");
    setImportant(dock,"right",`${size.edge}px`);
    setImportant(dock,"top",`${size.edge}px`);
    setImportant(dock,"bottom",`${size.edge}px`);
    setImportant(dock,"width",`${size.width}px`);
    setImportant(dock,"min-width",`${size.minWidth}px`);
    setImportant(dock,"max-width",`${size.maxWidth}px`);
    setImportant(dock,"height","auto");
    setImportant(dock,"min-height","0");
    setImportant(dock,"max-height","none");
    setImportant(dock,"border-radius",`${size.radius}px`);
    setImportant(dock,"box-sizing","border-box");

    /* Gemini behaviour: the content lane exists only while the rail is visible.
       Closing/hiding Thebe immediately gives the full market width back. */
    const reserve=dockIsVisible(dock)?`${size.width+size.laneGap}px`:"0px";
    setImportant(gate,"padding-right",reserve);
    return true;
  }

  function schedule(){
    if(frame)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      applyGeminiNarrowGeometry();
    });
  }

  function startObserver(){
    if(!window.MutationObserver)return;
    const root=document.body||document.documentElement;
    if(!root)return;
    const observer=new MutationObserver(records=>{
      for(const record of records){
        if(record.type==="attributes"){
          const target=record.target;
          if(target===document.body||target?.id===DOCK_ID||target?.closest?.(`#${DOCK_ID}`)){
            schedule();
            return;
          }
        }
        if([...record.addedNodes].some(node=>node?.nodeType===1&&(node.id===DOCK_ID||node.querySelector?.(`#${DOCK_ID}`)))){
          schedule();
          return;
        }
      }
    });
    observer.observe(root,{
      childList:true,
      subtree:true,
      attributes:true,
      attributeFilter:["hidden","aria-hidden","data-surface","data-expanded","data-keyboard","class","style"]
    });
  }

  const start=()=>{
    schedule();
    startObserver();
  };

  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});
  else start();

  window.addEventListener("load",schedule,{once:true});
  window.addEventListener("resize",schedule,{passive:true});
  window.addEventListener("pageshow",schedule,{passive:true});
  window.addEventListener("thebe:spatial-dock",schedule);
})();

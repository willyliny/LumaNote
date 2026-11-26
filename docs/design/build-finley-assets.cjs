// Export generated transparent masters; no redraw or background removal.
const fs=require('node:fs'),path=require('node:path');
const {chromium}=require('./.tools/node_modules/playwright');
const root=path.join(__dirname,'skins/finley/assets-v1');
const states={idle:'待命',listening:'聆聽',processing:'處理中',approval:'等待確認',suggestion:'有建議',paused:'勿擾／暫停',sleep:'休眠'};
(async()=>{
 const browser=await chromium.launch({executablePath:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 try {
 const page=await browser.newPage();const checks=[];
 const manifest={schemaVersion:1,id:'finley',rendering:'state-composite',canvas:384,pivot:{x:.5,y:.88},defaultMode:'local',defaultState:'idle',maxMountedLayers:2,transitionMs:160,modes:{}};
 for(const mode of ['local','cloud']){
  let runtimeBytes=0;const entries={};
  for(const [state,label] of Object.entries(states)){
   const file=path.join(root,mode,'masters',state+'.png');
   const data=await page.evaluate(async src=>{
    const im=new Image();im.src=src;await im.decode();const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(im,0,0);
    const p=x.getImageData(0,0,c.width,c.height).data;let b=[c.width,c.height,-1,-1],transparent=0;
    for(let y=0;y<c.height;y++)for(let xx=0;xx<c.width;xx++){const a=p[(y*c.width+xx)*4+3];if(a===0)transparent++;if(a>8){b=[Math.min(b[0],xx),Math.min(b[1],y),Math.max(b[2],xx),Math.max(b[3],y)];}}
    if(transparent/(c.width*c.height)<.15)throw Error('Master lacks real transparency');
    const exports=[];for(const size of [192,384]){const out=document.createElement('canvas');out.width=out.height=size;const ctx=out.getContext('2d');ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';const w=b[2]-b[0]+1,h=b[3]-b[1]+1,k=size*.75/Math.max(w,h),dw=w*k,dh=h*k;ctx.drawImage(im,b[0],b[1],w,h,(size-dw)/2,size*.875-dh,dw,dh);for(const ext of ['png','webp'])exports.push({size,ext,data:out.toDataURL('image/'+ext,.90).split(',')[1]});}
    return{width:im.width,height:im.height,bounds:b,transparentFraction:transparent/(c.width*c.height),exports};
   },'data:image/png;base64,'+fs.readFileSync(file).toString('base64'));
   for(const ex of data.exports){const bytes=Buffer.from(ex.data,'base64');const name=`${state}@${ex.size===192?'1':'2'}x.${ex.ext}`;fs.writeFileSync(path.join(root,mode,name),bytes);if(ex.ext==='webp')runtimeBytes+=bytes.length;}
   delete data.exports;checks.push({mode,state,...data});entries[state]={label,src:`${mode}/${state}@1x.webp`,src2x:`${mode}/${state}@2x.webp`,png:`${mode}/${state}@2x.png`,motion:'none'};
  }
  if(runtimeBytes>600000)throw Error(mode+' WebP size budget exceeded: '+runtimeBytes);
  manifest.modes[mode]={label:mode==='local'?'地端':'雲端',runtimeBytes,states:entries};
 }
 fs.writeFileSync(path.join(root,'states.json'),JSON.stringify(manifest,null,2));
 fs.writeFileSync(path.join(root,'validation.json'),JSON.stringify({checks,runtimeLimitPerMode:600000,normalization:'Alpha > 8 content bounds fit 75% canvas; centered horizontally; baseline 87.5%.',note:'PNG exports and masters are authoring files, not part of runtime WebP budget.'},null,2));
 const cards=Object.entries(manifest.modes).map(([mode,m])=>`<h2>${m.label}</h2><div class="grid">${Object.entries(m.states).map(([s,v])=>`<article><h3>${v.label}</h3><div class="samples">${['white','black','vivid'].map(bg=>`<div class="${bg}"><img src="${v.src2x}" alt="${m.label}${v.label}"></div>`).join('')}</div><small>${mode} / ${s}</small></article>`).join('')}</div>`).join('');
 fs.writeFileSync(path.join(root,'preview.html'),`<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>魚先生素材驗收</title><style>body{font:16px 'Microsoft JhengHei',sans-serif;background:#18212d;color:#eee;margin:30px}h1{font-size:25px}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}article{background:#283343;padding:12px;border-radius:10px}h3{margin:0 0 10px;font-size:16px}.samples{display:flex}.samples div{width:96px;height:128px;display:grid;place-items:center}img{width:96px;height:96px;object-fit:contain}.white{background:#fff}.black{background:#000}.vivid{background:#f04ea4}small{display:block;margin-top:10px;color:#bccddd}button,select{padding:8px;margin:8px}#stage{background:#eee;width:192px;height:192px}#stage img{width:192px;height:192px}</style><h1>魚先生 · 透明狀態素材</h1><p>96px 畫布檢查：白／黑／鮮豔色背景。七種狀態 × 兩種模式。</p><select id="mode"><option value="local">地端</option><option value="cloud">雲端</option></select><select id="state">${Object.entries(states).map(([s,l])=>`<option value="${s}">${l}</option>`).join('')}</select><div id="stage"><img id="active" alt="狀態預覽"></div>${cards}<script>function update(){document.getElementById('active').src=document.getElementById('mode').value+'/'+document.getElementById('state').value+'@2x.webp'}document.querySelectorAll('select').forEach(x=>x.onchange=update);update();</script></html>`);
 await page.setViewportSize({width:1450,height:1000});await page.goto(require('node:url').pathToFileURL(path.join(root,'preview.html')).href);await page.evaluate(()=>Promise.all([...document.images].map(i=>i.decode())));await page.screenshot({path:path.join(root,'review-board.png'),fullPage:true});
 console.log(JSON.stringify({states:checks.length,bytes:Object.fromEntries(Object.entries(manifest.modes).map(([k,v])=>[k,v.runtimeBytes]))}));
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});


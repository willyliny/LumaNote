/** Resolve a Finley state-composite manifest entry. Mode must be the actual runtime route. */
export function resolveFinleyState(manifest, mode, state='idle', {scale=2,reducedMotion=false}={}) {
 if(manifest?.id!=='finley'||manifest.rendering!=='state-composite')throw new Error('Unsupported Finley manifest');
 if(!Object.hasOwn(manifest.modes,mode))throw new Error('Unknown execution mode');
 if(scale!==1&&scale!==2)throw new Error('Scale must be 1 or 2');
 const states=manifest.modes[mode].states;
 const resolved=Object.hasOwn(states,state)?state:'idle';
 const entry=states[resolved];
 return {mode,state:resolved,label:manifest.modes[mode].label+' · '+entry.label,src:scale===2?entry.src2x:entry.src,transitionMs:reducedMotion||resolved==='paused'||resolved==='sleep'?0:manifest.transitionMs,motion:'none'};
}

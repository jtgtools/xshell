import { ReferenceQuantities, ShellResultants } from '../../tools/reference/common/types.js';
import { CrossvalModel } from './modelBuilders.js';

export type CrossvalMutation = 'rotation-sign'|'pressure-direction'|'recovery-scale';

export function applyMutationToModel(model:CrossvalModel,mutation?:CrossvalMutation):CrossvalModel{
  if(mutation!=='pressure-direction')return model;
  return {
    ...model,
    loads:model.loads.map(load=>load.type==='pressure'?{...load,value:-load.value}:load),
  };
}

function scaleResultants(value:ShellResultants,factor:number):ShellResultants{
  return {
    Nx:value.Nx*factor,Ny:value.Ny*factor,Nxy:value.Nxy*factor,
    Mx:value.Mx*factor,My:value.My*factor,Mxy:value.Mxy*factor,
    Qx:value.Qx*factor,Qy:value.Qy*factor,
  };
}

export function applyMutationToQuantities(quantities:ReferenceQuantities,mutation?:CrossvalMutation):ReferenceQuantities{
  if(mutation==='rotation-sign'&&quantities.rotation)return {
    ...quantities,rotation:quantities.rotation.map(value=>-value) as [number,number,number],
  };
  if(mutation==='recovery-scale'){
    const factor=.5;
    return {
      ...quantities,
      resultants:quantities.resultants?scaleResultants(quantities.resultants,factor):undefined,
      stressTop:quantities.stressTop?{xx:quantities.stressTop.xx*factor,yy:quantities.stressTop.yy*factor,xy:quantities.stressTop.xy*factor}:undefined,
      stressBot:quantities.stressBot?{xx:quantities.stressBot.xx*factor,yy:quantities.stressBot.yy*factor,xy:quantities.stressBot.xy*factor}:undefined,
      vonMisesTop:quantities.vonMisesTop===undefined?undefined:quantities.vonMisesTop*factor,
      vonMisesBot:quantities.vonMisesBot===undefined?undefined:quantities.vonMisesBot*factor,
    };
  }
  return quantities;
}

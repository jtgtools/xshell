import { describe, expect, it } from 'vitest';
import { CaseResult, Node, ReactionForce } from '../core/types.js';
import { aggregateSolveReactions } from '../benchmarks/crossval/reactions.js';
import { aggregateCalculixReactions, CalculixRun } from '../tools/reference/cases/generateCase.js';
import { CrossvalModel } from '../benchmarks/crossval/modelBuilders.js';

describe('cross-validation reaction aggregation', () => {
  const result=(reactions:ReactionForce[],displacements=new Float64Array(6)):CaseResult=>({
    reactions,displacements,elementResults:[],nodeResults:[],metadata:{} as CaseResult['metadata'],
  });

  it('uses solver-extracted translational and rotational reactions', () => {
    const nodes:Node[]=[{id:0,x:2,y:3,z:0}];
    const reactions:ReactionForce[]=[
      {nodeId:0,dof:0,value:5},
      {nodeId:0,dof:2,value:7},
      {nodeId:0,dof:4,value:11},
    ];
    const model:CrossvalModel={nodes,elements:[],bcs:[],loads:[]};
    const aggregate=aggregateSolveReactions(result(reactions),model);
    expect(aggregate.reactionForce).toEqual([5,0,7]);
    expect(aggregate.reactionMoment).toEqual([21,-3,-15]);
  });

  it('honors global directions for skew-support reactions', () => {
    const nodes:Node[]=[{id:0,x:0,y:0,z:0}];
    const reactions:ReactionForce[]=[
      {nodeId:0,dof:0,value:10,direction:[.6,.8,0]},
      {nodeId:0,dof:3,value:5,direction:[0,0,1]},
    ];
    const model:CrossvalModel={nodes,elements:[],bcs:[],loads:[]};
    const aggregate=aggregateSolveReactions(result(reactions),model);
    expect(aggregate.reactionForce).toEqual([6,8,0]);
    expect(aggregate.reactionMoment).toEqual([0,0,5]);
  });

  it('includes elastic spring reactions omitted from CaseResult.reactions', () => {
    const model:CrossvalModel={
      nodes:[{id:0,x:2,y:3,z:0}],elements:[],loads:[],
      bcs:[{type:'spring',nodeId:0,dof:2,stiffness:1000}],
    };
    const displacements=new Float64Array(6);displacements[2]=-.25;
    const aggregate=aggregateSolveReactions(result([],displacements),model);
    expect(aggregate.reactionForce).toEqual([0,0,250]);
    expect(aggregate.reactionMoment).toEqual([750,-500,0]);
  });

  it('aggregates actual CalculiX support-force output', () => {
    const model:CrossvalModel={nodes:[{id:0,x:2,y:3,z:0}],elements:[],bcs:[],loads:[]};
    const run:CalculixRun={displacements:[],stresses:[],referenceNodes:model.nodes,command:'ccx',reactions:[{nodeId:1,fx:5,fy:0,fz:7}]};
    const aggregate=aggregateCalculixReactions(run,model);
    expect(aggregate.reactionForce).toEqual([5,0,7]);
    expect(aggregate.reactionMoment).toEqual([21,-14,-15]);
  });

  it('subtracts applied loads from constrained CalculiX RF entries', () => {
    const model:CrossvalModel={nodes:[{id:0,x:2,y:3,z:0}],elements:[],bcs:[],loads:[]};
    const run:CalculixRun={
      displacements:[],stresses:[],referenceNodes:model.nodes,command:'ccx',
      reactions:[{nodeId:1,fx:0,fy:0,fz:25}],
      constrainedDofs:new Set(['1,2']),
      appliedLoads:new Map([[1,[0,0,-100]]]),
    };
    const aggregate=aggregateCalculixReactions(run,model);
    expect(aggregate.reactionForce).toEqual([0,0,125]);
    expect(aggregate.reactionMoment).toEqual([375,-250,0]);
  });
});

const orgId='00D2x000000Ei4oEAC';
export function fixture() {
  const actor='005000000000001AAA';
  const expected={candidateSha:'8fc6311930ecab74dd700fe11055a808901cdf7c',buildId:'synthetic-build-id-1',
    deploymentId:'dpl_Synthetic1',orgId,runtimeActorId:actor,event:{
      id:'a00000000000001AAA',ownerId:'005000000000002AAA',childId:'a00000000000002AAA',paymentDate:'2026-12-01',direction:'Buy',nativeCurrency:'EUR',nativeAmount:'100.00',usdAmount:'125.00',
      fxRevision:'00000000-0000-4000-8000-000000000001',
    },cases:[
      {pair:'EUR/USD',date:'2026-12-01',approvedRate:{rateId:'00000000-0000-4000-8000-000000000001',
        rate:'1.25',effectiveFrom:'2026-12-01',effectiveTo:'2026-12-03'}},
      {pair:'USD/HKD',date:'2026-12-01',approvedRate:{rateId:'00000000-0000-4000-8000-000000000002',
        rate:'7.80',effectiveFrom:'2026-11-29',effectiveTo:'2026-12-01'}},
      {pair:'USD/HKD',date:'2026-11-01',approvedRate:null},
    ]};
  const alias={id:expected.deploymentId,sha:expected.candidateSha,buildId:expected.buildId};
  return {expected,liveBefore:{...alias},liveAfter:{...alias},config:{rangesEnabled:true,completionReadEnabled:true},
    stagedDenials:{callback:{status:404,code:'SALESFORCE_COMPANY_FX_UNAVAILABLE'},
      cashReport:{status:403,code:'FCOS_DEPLOYMENT_READ_ONLY'}},
    valuation:expected.cases.map(({pair,date,approvedRate},i)=>{
      const requestId=String(i).padStart(32,'0');
      return {httpStatus:200,sentRequestId:requestId,body:{ok:true,version:2,purpose:'valuation',
        environment:'production',orgId,requestId,pair,valuationDate:date,rate:structuredClone(approvedRate)}};
    }),
    canonicalCashReport:{status:200,deploymentId:expected.deploymentId,buildId:expected.buildId,businessWrites:0,
      body:{
        filters:{fromDate:'2026-12-01',toDate:'2026-12-01',direction:'Buy'},
        events:[{id:expected.event.id,paymentDate:'2026-12-01',direction:'Buy',kind:'Payment',basis:'cash-date-v2',
          valuationStatus:'valued',nativeCurrency:'EUR',nativeAmount:'100.00',usdAmount:'125.00',usdCashFlow:'-125.00',
          fxRevision:expected.event.fxRevision}],
        daily:[{eventCount:1,pendingCount:0,usdComplete:true,valuedUsdCashFlow:'-125.00',usdCashFlow:'-125.00',
          paymentDate:'2026-12-01',direction:'Buy'}],
        totalsByDirection:[{eventCount:1,pendingCount:0,usdComplete:true,valuedUsdCashFlow:'-125.00',usdCashFlow:'-125.00',direction:'Buy'}],
      }},
    salesforce:{orgId,valuationEnabled:false,valuationEntryEnabled:false,businessWrites:0},
    report:{orgId,actorId:actor,done:true,hasRequiredReadGrant:true,businessWrites:0,
      scope:{fromDate:'2026-12-01',toDate:'2026-12-01',direction:'Buy'},
      rows:[{id:expected.event.id,ownerId:expected.event.ownerId,paymentDate:'2026-12-01',direction:'Buy',
        valuations:[{id:expected.event.childId,parentId:expected.event.id}]}]},
  };
}

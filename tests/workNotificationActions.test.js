import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

// Exercise the component callbacks without rendering the popover or invoking a provider.
const source = readFileSync(new URL('../src/components/WorkNotifications.jsx', import.meta.url), 'utf8');
const start = source.indexOf('  const [verificationMessage,');
const end = source.indexOf('  const unavailableLabel', start);
assert(start > 0 && end > start);
const notice = { id:'example', notificationIds:['one','two'], link:'/ReviewQueue' };
const success = { data:{ notifications:[], unreadCount:0 } };
function mount(invoke) {
  const destinations = [];
  const statuses = [];
  const context = {
    appClient:{ functions:{ invoke } }, NOTIFICATION_LIMIT:40,
    useRef:current=>({current}), useCallback:f=>f, useEffect:()=>{},
    useNavigate:()=>target=>destinations.push(target),
    useLayoutEffect:fn=>fn(),
    useState:value=>[value,next=>{ if (value==='') statuses.push(next); }],
  };
  const handlers = runInNewContext('(()=>{'+source.slice(start,end)+
    'return {openNotification,markRead,updateNotification,verifySystemIncident,currentFilters,panelRevision};})()',context);
  return { ...handlers, destinations, statuses };
}

test('concurrent read, state and verification clicks send one action until it settles',async()=>{
  const gate = Promise.withResolvers();
  const calls = [];
  const ui = mount(async(action,params)=>{calls.push([action,params]);return gate.promise;});
  const active = ui.openNotification(notice);
  const others = [ui.markRead(),ui.openNotification(notice),ui.updateNotification(notice,'handled'),
    ui.verifySystemIncident({incidentSignature:'synthetic'})];
  gate.resolve(success);
  await Promise.all([active,...others]);
  assert.deepEqual(calls.map(([action])=>action),['workNotificationsRead']);
  assert.deepEqual(calls[0][1].notificationIds,notice.notificationIds);
  assert.deepEqual(ui.destinations,[notice.link]);
  await ui.updateNotification(notice,'handled');
  assert.equal(calls.at(-1)[0],'workNotificationsState');
});

test('unconfirmed reads keep the panel open and never automatically repeat a write',async()=>{
  for (const outcome of [{error:'private'}, {cancelled:true}, null, {}, 'throw']) {
    const calls = [];
    const ui = mount(async action=>{
      calls.push(action);
      if (action==='workNotificationsList') return success;
      if (outcome==='throw') throw Error('private');
      return { data:outcome };
    });
    await ui.openNotification(notice);
    assert.deepEqual(ui.destinations,[]);
    assert.deepEqual(calls,['workNotificationsRead','workNotificationsList']);
    assert.match(ui.statuses.at(-1),/could not confirm/i);
    assert(!ui.statuses.at(-1).includes('private'));
  }
});

test('a lost state response refreshes only the current filter and releases the action lock',async()=>{
  const calls = [];
  const ui = mount(async(action,body)=>{
    calls.push([action,body]);
    if (action==='workNotificationsState') throw Error('private');
    return success;
  });
  await ui.updateNotification(notice,'snoozed');
  await ui.openNotification(notice);
  assert.deepEqual(calls.map(([action])=>action),['workNotificationsState','workNotificationsList','workNotificationsRead']);
  assert.equal(calls[1][1].state,'active');
  assert.deepEqual(ui.destinations,[notice.link]);
});

test('a filter change prevents a late response navigating away from the new list',async()=>{
  const gate = Promise.withResolvers();
  const calls = [];
  const ui = mount(async(action,body)=>{calls.push([action,body]);return gate.promise;});
  const first = ui.openNotification(notice);
  ui.currentFilters.current = {state:'unread',source:'markets'};
  gate.resolve(success);
  await first;
  assert.deepEqual(ui.destinations,[]);
  assert.equal(calls[1][1].source,'markets');
  assert.equal(calls[1][1].state,'unread');
});

test('closing the popover or unmounting while marking read cancels delayed navigation',async()=>{
  for (const close of [ui=>ui.panelRevision.current++,ui=>{ui.currentFilters.current=null;}]) {
    const gate = Promise.withResolvers();
    const ui = mount(()=>gate.promise);
    const first = ui.openNotification(notice);
    close(ui);
    gate.resolve(success);
    await first;
    assert.deepEqual(ui.destinations,[]);
  }
});

test('an incident verification blocks conflicting writes and releases on error',async()=>{
  const gate = Promise.withResolvers();
  const calls = [];
  const ui = mount(async action=>{
    calls.push(action);
    if (action==='systemErrorVerify') return gate.promise;
    return success;
  });
  const first = ui.verifySystemIncident({incidentSignature:'synthetic'});
  await ui.markRead();
  await ui.updateNotification(notice,'handled');
  assert.deepEqual(calls,['systemErrorVerify']);
  gate.reject(Error('offline'));
  await first;
  await ui.markRead();
  assert.deepEqual(calls,['systemErrorVerify','workNotificationsRead']);
});

test('already-read links open directly and a mark-all request omits notification IDs',async()=>{
  const calls = [];
  const ui = mount(async(action,body)=>{calls.push([action,body]);return success;});
  await ui.openNotification({...notice,readAt:'2026-12-01'});
  assert.deepEqual(ui.destinations,[notice.link]);
  assert.equal(calls.length,0);
  await ui.markRead();
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],'workNotificationsRead');
  assert.equal(Object.hasOwn(calls[0][1],'notificationIds'),false);
});

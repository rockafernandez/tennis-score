const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { Watch4Link, decodeEvent, encodeScore, SCORE, ACK, EVENT } = require('../watch4.js');

const bytes = text => new TextEncoder().encode(text);
test('BLE packet parsing rejects malformed IDs and players', () => {
  assert.deepEqual(decodeEvent(bytes('abcd12340001:p1')), { id: 'abcd12340001', player: 'p1' });
  for (const text of ['abcd12340001:p3', 'p1', 'abcd12340001:p1\n', 'abcd1234000X:p1']) {
    assert.equal(decodeEvent(bytes(text)), null);
  }
});
test('receipt is sent after persistence; rejected and invalid inputs do not score', async () => {
  const order = [];
  const link = new Watch4Link({ onPoint: async event => { order.push('save:' + event.player); return true; }, onStatus() {} });
  link.connected = true;
  link.ack = { async writeValueWithResponse(value) { order.push(new TextDecoder().decode(value)); } };
  await link.receive(bytes('abcd12340001:p2'));
  assert.deepEqual(order, ['save:p2', 'A:abcd12340001']);
  link.onPoint = () => false;
  await link.receive(bytes('abcd12340002:p1'));
  assert.equal(order.at(-1), 'N:abcd12340002');
  const count = order.length;
  await link.receive(bytes('malformed'));
  assert.equal(order.length, count);
  link.onPoint = () => { throw Error('storage failure'); };
  await assert.rejects(link.receive(bytes('abcd12340003:p1')));
  assert.equal(order.length, count);
});
test('unsupported browser and disconnect report truthful connection state', async () => {
  const statuses = [];
  const link = new Watch4Link({ onPoint() {}, onStatus: (...args) => statuses.push(args) });
  await link.connect();
  assert.match(statuses.at(-1)[0], /Chrome en Android/);
  assert.equal(link.connected, false);
  link.connected = true;
  link.disconnect();
  assert.equal(link.connected, false);
});

function app(fullscreenMode = "unsupported") {
  const listeners = new Map();
  let connectCalls = 0, disconnectCalls = 0;
  const bodyClasses = new Set();
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      textContent: '', value: '', classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(name, callback) { this.events[name] = callback; }, events: {}, style: {}, dataset: {},
      setAttribute(name, value) { this[name] = value; }, focus() {},
    });
    return elements.get(id);
  }
  const storage = new Map();
  const context = {
    console, TextEncoder, TextDecoder,
    Watch4Link: class extends Watch4Link {
      connect() { connectCalls++; this.connected = true; }
      disconnect() { disconnectCalls++; this.connected = false; }
    },
    navigator: {}, location: { protocol: 'https:' },
    document: {
      hidden: false, getElementById: element,
      body: { classList: { add: name => bodyClasses.add(name), remove: name => bodyClasses.delete(name) } },
      addEventListener: (name, callback) => listeners.set(name, callback), querySelector: () => null,
    },
    localStorage: { getItem: k => storage.get(k) || null, setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) },
    setTimeout() { return 1; }, clearTimeout() {}, setInterval() { return 1; }, clearInterval() {},
    window: { addEventListener() {}, scrollY: 123, scrollTo() {} }, confirm: () => true,
  };
  if (fullscreenMode === "native") {
    element('matchView').requestFullscreen = async () => {
      context.document.fullscreenElement = element('matchView');
      listeners.get('fullscreenchange')();
    };
    context.document.exitFullscreen = async () => {
      context.document.fullscreenElement = null;
      listeners.get('fullscreenchange')();
    };
  } else if (fullscreenMode === "denied") {
    element('matchView').requestFullscreen = async () => { throw Error('not allowed'); };
  }
  vm.createContext(context);
  let source = fs.readFileSync(require.resolve('../app.js'), 'utf8');
  // Canvas pixels are irrelevant to scoring; keep the winner view logic active.
  source = source.replace('    drawSummaryCanvas();\n  }\n\n  function metadataText()', '  }\n\n  function metadataText()');
  source = source.replace(/\}\)\(\);\s*$/, `globalThis.api = {
    start() { match = newMatch({p1:'ME',p2:'RIVAL'}); history=[]; saveMatch(); },
    point: receiveWatchPoint, addPoint, undo, watchScore, state() { return JSON.parse(JSON.stringify(match)); },
    finish() { match.phase='finished'; }, setHidden(v) { document.hidden=v; },
    breakStorage() { localStorage.setItem=() => { throw Error('quota'); }; },
    reload() { loadSaved(); },
    enter: enterScoreboardFullscreen, leave: leaveScoreboardFullscreen,
    show: showView, connect: activateWatch,
    layout: applyLayout, render, setPhase(phase) { match.phase = phase; },
    focused() { return scoreboardFocused; },
    link() { return watchLink; }
  }; })();`);
  vm.runInContext(source, context);
  context.api.start();
  context.api.nativeLateEnter = () => {
    context.document.fullscreenElement = element('matchView');
    listeners.get('fullscreenchange')();
  };
  context.api.nativeExit = () => {
    context.document.fullscreenElement = null;
    listeners.get('fullscreenchange')();
  };
  context.api.disabled = id => !!element(id).disabled;
  context.api.tap = id => {
    const control = element(id);
    assert.equal(typeof control.events.click, 'function', id + ' has a click handler');
    if (!control.disabled) control.events.click();
  };
  context.api.digits = id => element(id).dataset.value;
  context.api.selected = id => element(id)['aria-pressed'];
  context.api.layoutClass = () => bodyClasses.has('scoreboard-led');
  context.api.layoutPreference = () => storage.get('tennisScoreProLayout');
  context.api.escape = () => listeners.get('keydown')({ key: 'Escape' });
  context.api.modeClass = () => bodyClasses.has('scoreboard-focus');
  context.api.connectionCalls = () => ({ connectCalls, disconnectCalls });
  context.api.nativeElement = () => context.document.fullscreenElement;
  return context.api;
}
test('Watch4 points use existing tennis rules; duplicate receipts survive reload and undo', () => {
  const a = app();
  assert.equal(a.point({id:'abcd12340001', player:'p1'}), true);
  assert.equal(a.state().points.p1, 1);
  a.point({id:'abcd12340001', player:'p1'});
  assert.equal(a.state().points.p1, 1);
  a.undo();
  assert.equal(a.state().points.p1, 0);
  a.point({id:'abcd12340001', player:'p1'});
  assert.equal(a.state().points.p1, 0);
  a.reload();
  a.point({id:'abcd12340001', player:'p1'});
  assert.equal(a.state().points.p1, 0);
  for (let i=2;i<=5;i++) a.point({id:`abcd1234${i.toString(16).padStart(4,'0')}`, player:'p1'});
  assert.equal(a.state().games.p1, 1);
  assert.equal(a.state().points.p1, 0);
  a.point({id:'abcd12340006',player:'p2'});
  assert.equal(a.state().points.p2,1);
});
test('hidden/finished matches reject new points, and failed persistence rolls back', () => {
  const a=app();
  a.setHidden(true);
  assert.equal(a.point({id:'abcd12340001',player:'p1'}),false);
  assert.equal(a.state().points.p1,0);
  a.setHidden(false);
  a.finish();
  assert.equal(a.point({id:'abcd12340001',player:'p1'}),false);
  const b=app();
  b.breakStorage();
  assert.throws(() => b.point({id:'abcd12340001',player:'p1'}));
  assert.equal(b.state().points.p1,0);
  assert.equal(b.state().watchReceipts,undefined);
});
test('No-Ad, sets, tie-break and super tie-break scoring remain intact', () => {
  const a=app();
  for(let i=0;i<3;i++){a.addPoint('p1');a.addPoint('p2');}
  a.addPoint('p2');
  assert.equal(a.state().games.p2,1); // No-Ad at 40-40
  // Fresh match: 6-0 set then 0-6 set -> STB.
  a.start();
  for(let i=0;i<24;i++) a.addPoint('p1');
  assert.equal(a.state().setsWon.p1,1);
  for(let i=0;i<24;i++) a.addPoint('p2');
  assert.equal(a.state().phase,'stb');
  // Avoid summary canvas in this DOM-free test; test STB server and point updates.
  for(let i=0;i<9;i++) a.addPoint('p1');
  assert.equal(a.state().tiePoints.p1,9);
  a.start();
  for(let game=0;game<12;game++) for(let point=0;point<4;point++) a.addPoint(game%2 ? 'p2':'p1');
  assert.equal(a.state().phase,'tiebreak');
  for(let i=0;i<7;i++) a.addPoint('p1');
  assert.equal(a.state().completedSets[0].p1,7);
  assert.equal(a.state().completedSets[0].p2,6);
});

for (const mode of ['native', 'unsupported', 'denied']) {
  test(`fullscreen ${mode}: points, saved match and BLE link survive entering/leaving`, async () => {
    const a = app(mode);
    await a.connect();
    const link = a.link();
    const started = a.state().startedAt;
    await a.enter();
    assert.equal(a.focused(), true);
    assert.equal(a.modeClass(), true);
    if (mode === 'native') assert.ok(a.nativeElement());
    a.addPoint('p1');
    assert.equal(a.point({ id:'abcd12340001', player:'p2' }), true);
    a.leave();
    assert.equal(a.focused(), false);
    assert.equal(a.modeClass(), false);
    assert.equal(a.state().points.p1, 1);
    assert.equal(a.state().points.p2, 1);
    assert.equal(a.state().startedAt, started);
    assert.equal(a.link(), link);
    assert.equal(link.connected, true);
    assert.deepEqual(a.connectionCalls(), { connectCalls:1, disconnectCalls:0 });
    a.reload();
    assert.equal(a.state().points.p1, 1);
    assert.equal(a.state().points.p2, 1);
    await a.enter();
    a.escape();
    assert.equal(a.focused(), false);
    assert.equal(a.modeClass(), false);
  });
}
test('system exit and leaving the match clear fullscreen without disconnecting BLE', async () => {
  const a = app('native');
  await a.connect();
  await a.enter();
  a.nativeExit();
  assert.equal(a.focused(),false);
  assert.equal(a.modeClass(),false);
  await a.enter();
  a.show('winner');
  assert.equal(a.focused(),false);
  assert.equal(a.modeClass(),false);
  assert.equal(a.link().connected,true);
  assert.deepEqual(a.connectionCalls(),{ connectCalls:1, disconnectCalls:0 });
  a.finish();
  await a.enter();
  assert.equal(a.focused(),false);
});

test('late native fullscreen completion cannot reopen an already closed scoreboard view', async () => {
  const a = app('native');
  await a.enter();
  a.leave();
  a.nativeLateEnter();
  assert.equal(a.focused(), false);
  assert.equal(a.modeClass(), false);
  assert.equal(a.nativeElement(), null);
});

test('LED and classic scoreboards share points, sets, clock and one BLE session', async () => {
  const a = app('native');
  await a.connect();
  a.layout(true);
  assert.equal(a.selected('layoutLed'), 'true');
  assert.equal(a.layoutClass(), true);
  assert.equal(a.layoutPreference(), 'led');
  assert.equal(a.digits('ledSet1-1'), '0');
  assert.equal(a.digits('ledSet1-2'), '–');
  assert.match(a.digits('ledClock'), /^\d{2,}:\d{2}:\d{2}$/);
  await a.enter();
  assert.equal(a.point({id:'abcd12340021', player:'p1'}), true);
  assert.equal(a.digits('ledPoint1'), '15');
  a.layout(false);
  assert.equal(a.state().points.p1, 1);
  assert.equal(a.selected('layoutClassic'), 'true');
  a.addPoint('p2');
  a.layout(true);
  assert.equal(a.digits('ledPoint2'), '15');
  a.leave();
  assert.deepEqual(a.connectionCalls(), {connectCalls:1, disconnectCalls:0});
  assert.equal(a.link().connected, true);
});
test('LED columns show set history, live games and deciding super tie-break', () => {
  const a = app();
  a.layout(true);
  for (let i=0;i<24;i++) a.addPoint('p1');
  assert.equal(a.digits('ledSet1-1'), '6');
  assert.equal(a.digits('ledSet2-1'), '0');
  assert.equal(a.digits('ledSet1-2'), '0');
  for (let i=0;i<24;i++) a.addPoint('p2');
  assert.equal(a.state().phase,'stb');
  assert.equal(a.digits('ledPoint1'), '–');
  assert.equal(a.digits('ledSet1-3'), '0');
  a.addPoint('p2');
  assert.equal(a.digits('ledSet2-3'), '1');
});

test('Classic game taps reset points and advance service; undo restores the original point and server', () => {
  const a = app();
  a.tap('pointP2');
  a.tap('pointP2');
  a.tap('gameP1');
  assert.deepEqual({...a.state().games}, {p1:1,p2:0});
  assert.deepEqual({...a.state().points}, {p1:0,p2:0});
  assert.equal(a.state().server, 'p2');
  a.tap('undoBtn');
  assert.deepEqual({...a.state().games}, {p1:0,p2:0});
  assert.deepEqual({...a.state().points}, {p1:0,p2:2});
  assert.equal(a.state().server, 'p1');
});
test('LED awards only games in the current set and gives only points in a tie-break', () => {
  const a = app();
  a.layout(true);
  assert.equal(a.disabled('ledSet1-2'), true);
  a.tap('ledSet1-2');
  assert.equal(a.state().games.p1, 0);
  for (let i = 0; i < 6; i++) {
    a.tap('ledSet1-1');
    a.tap('ledSet2-1');
  }
  assert.equal(a.state().phase, 'tiebreak');
  assert.equal(a.disabled('gameP1'), true);
  assert.equal(a.disabled('ledSet1-1'), true);
  a.tap('ledSet1-1');
  a.tap('ledPoint1');
  assert.deepEqual({...a.state().games}, {p1:6,p2:6});
  assert.equal(a.state().tiePoints.p1, 1);
  a.tap('undoBtn');
  a.tap('undoBtn');
  assert.equal(a.state().phase, 'game');
  assert.deepEqual({...a.state().games}, {p1:6,p2:5});
  assert.equal(a.disabled('ledSet1-1'), false);
});
test('LED super tie-break cell adds one point without awarding a game', () => {
  const a = app();
  a.layout(true);
  for (let i=0;i<6;i++) a.tap('ledSet1-1');
  for (let i=0;i<6;i++) a.tap('ledSet2-2');
  assert.equal(a.state().phase,'stb');
  assert.equal(a.disabled('ledSet1-1'),true);
  assert.equal(a.disabled('ledSet1-2'),true);
  assert.equal(a.disabled('ledPoint1'),true);
  a.tap('ledSet1-3');
  assert.equal(a.digits('ledSet1-3'), '1');
  assert.deepEqual({...a.state().games}, {p1:0,p2:0});
});
test('A game that wins the match can be undone from the winner screen', () => {
  const a = app();
  for (let i=0;i<11;i++) a.tap('gameP1');
  a.tap('pointP2');
  a.tap('gameP1');
  assert.equal(a.state().phase,'finished');
  assert.equal(a.state().winner,'p1');
  assert.equal(a.disabled('winnerUndo'),false);
  a.tap('winnerUndo');
  assert.equal(a.state().phase,'game');
  assert.deepEqual({...a.state().games},{p1:5,p2:0});
  assert.deepEqual({...a.state().points},{p1:0,p2:1});
  assert.equal(a.state().winner,null);
});

test('undo notifications preserve the earlier point packet format', () => {
  assert.deepEqual(decodeEvent(bytes('abcd12340001:undo')), {id:'abcd12340001', action:'undo'});
  assert.equal(decodeEvent(bytes('abcd12340001:undo!')), null);
  assert.deepEqual([...encodeScore(null)], [1,0,0,0,0,0,0,0,0,0,0,0]);
  assert.deepEqual([...encodeScore({
    phase:2, indicator:2, canUndo:true, sets:[1,0], games:[6,6], points:[300,299]
  })], [1,2,1,2,1,0,6,6,1,44,1,43]);
});
test('a watch undo persists the restored score and idempotent receipt together', () => {
  const a = app();
  a.tap('pointP1');
  a.tap('pointP2');
  const event = {id:'abcd12340021',action:'undo'};
  assert.equal(a.point(event),true);
  assert.deepEqual({...a.state().points},{p1:1,p2:0});
  assert.equal(a.point(event),true);
  assert.deepEqual({...a.state().points},{p1:1,p2:0});
  a.reload();
  assert.equal(a.point(event),true);
  assert.equal(a.point({id:'abcd12340022',action:'undo'}),false);
  assert.deepEqual({...a.state().points},{p1:1,p2:0});
});
test('watch undo rejects a hidden page and restores score and history on failed storage', () => {
  const a = app();
  a.tap('pointP1');
  a.setHidden(true);
  const event = {id:'abcd12340023',action:'undo'};
  assert.equal(a.point(event),false);
  a.setHidden(false);
  a.breakStorage();
  assert.throws(() => a.point(event), /quota/);
  assert.equal(a.state().points.p1,1);
  assert.equal(a.watchScore().canUndo,true);
  assert.equal((a.state().watchReceipts || []).includes(event.id),false);
});
test('watch undo can reverse a whole game, including the game that finished the match', () => {
  const a = app();
  for (let i=0;i<12;i++) a.tap('gameP1');
  assert.equal(a.watchScore().phase,4);
  assert.equal(a.watchScore().canUndo,true);
  assert.equal(a.point({id:'abcd12340024',action:'undo'}),true);
  assert.equal(a.watchScore().phase,1);
  assert.deepEqual([...a.watchScore().games],[5,0]);
});
test('browser sends initial and updated score to new APKs; old APK still accepts points', async () => {
  for (const modern of [true,false]) {
    const writes = [];
    let score = {phase:1,indicator:1,canUndo:false,sets:[0,0],games:[0,0],points:[0,0]};
    const eventChar = {addEventListener(){},removeEventListener(){},async startNotifications(){}};
    const service = {
      async getCharacteristic(uuid) {
        if (uuid === EVENT) return eventChar;
        if (uuid === ACK) return { async writeValueWithResponse(data){ writes.push(new TextDecoder().decode(data)); } };
        if (uuid === SCORE && modern) return { async writeValueWithResponse(data){ writes.push([...data]); } };
        throw Error('Not found');
      }
    };
    const device = {addEventListener(){},removeEventListener(){},gatt:{async connect(){return {async getPrimaryService(){return service;}};}}};
    const link=new Watch4Link({bluetooth:{async requestDevice(){return device;}},onStatus(){},getScore:()=>score,
      onPoint(event){
        score={...score,canUndo:event.player==='p1',points:event.player==='p1'?[15,0]:[0,0]};
        link.queueScore();
        return true;
      }});
    await link.connect();
    await link.queue;
    assert.equal(link.connected,true);
    // A local input has no watch notification; it still sends the new score.
    score={...score,games:[1,0]};
    link.queueScore();
    await link.queue;
    const payload=bytes('abcd12340025:p1');
    link.onEvent({target:{value:new DataView(payload.buffer)}});
    await link.queue;
    await link.queue;
    if (modern) assert.deepEqual(writes, [
      [1,1,0,1,0,0,0,0,0,0,0,0], [1,1,0,1,0,0,1,0,0,0,0,0],
      'A:abcd12340025', [1,1,1,1,0,0,1,0,0,15,0,0]
    ]);
    else assert.deepEqual(writes,['A:abcd12340025']);
  }
});

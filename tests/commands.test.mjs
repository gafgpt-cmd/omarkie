import test from "node:test";
import assert from "node:assert/strict";
import { commandForKey, commandKey, commandDefinitions, commandOff, commandsByAction, shortcutLabel } from "../src/commands.ts";
const event = (code, modifiers={}) => ({code,key:code.replace(/^Key/,''),metaKey:false,ctrlKey:false,altKey:false,shiftKey:false,...modifiers});
test("PC shortcuts use the Windows/Linux profile rather than the Mac alternatives",()=>{
  Object.defineProperty(navigator,'platform',{value:'Linux x86_64',configurable:true});
  for(const [code,modifiers,action] of [['KeyP',{},'quick-open'],['KeyT',{},'table'],['KeyK',{shiftKey:true},'code'],['KeyM',{shiftKey:true},'math-block'],['Digit1',{shiftKey:true},'outline'],['BracketLeft',{shiftKey:true},'ordered-list'],['F3',{ctrlKey:false},'find-next']]) {
    assert.equal(commandForKey(event(code,{ctrlKey:true,...modifiers})),action);
  }
  assert.equal(commandForKey(event('KeyI',{ctrlKey:true,shiftKey:true})),'image');
  assert.equal(commandForKey(event('Digit5',{altKey:true,shiftKey:true})),'strike');
});
test("display size shortcuts no longer change paragraph structure", () => {
  for (const platform of ['MacIntel', 'Linux x86_64']) {
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
    const modifiers = platform === 'MacIntel' ? { metaKey: true } : { ctrlKey: true };
    for (const [code, action] of [['Equal', 'text-larger'], ['Minus', 'text-smaller'], ['Digit0', 'text-reset']]) assert.equal(commandForKey(event(code, modifiers)), action);
    assert.equal(commandForKey(event('Equal', { ...modifiers, altKey: true })), 'heading-up');
  }
});
test("Mac shortcuts retain their documented bindings and each platform has no duplicate accelerator",()=>{
  Object.defineProperty(navigator,'platform',{value:'MacIntel',configurable:true});
  assert.equal(commandForKey(event('KeyT',{metaKey:true})),'newTab');
  assert.equal(commandForKey(event('KeyT',{metaKey:true,altKey:true})),'table');
  assert.equal(commandForKey(event('KeyO',{metaKey:true,shiftKey:true})),'quick-open');
  for(const platform of ['MacIntel','Win32','Linux x86_64']) {
    Object.defineProperty(navigator,'platform',{value:platform,configurable:true});
    const keys=commandDefinitions.map(commandKey).filter(Boolean);
    assert.equal(new Set(keys).size,keys.length,platform);
  }
});
test("command search offers only what can run here, and key names stay short", () => {
  const off = (action, rendered, context) => commandOff(commandsByAction.get(action), rendered, false, context);
  assert.ok(off("bold", false, "source"));
  assert.ok(off("table-row", true, "paragraph_open"));
  assert.ok(off("task-toggle", true, "paragraph_open"));
  assert.ok(!off("task-toggle", true, "bullet_list_open"));
  assert.ok(commandOff(commandsByAction.get("save"), true, true, ""));
  assert.ok(!off("reading-layers", false, "source"));
  Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64', configurable: true });
  assert.equal(shortcutLabel("Mod-Alt-ArrowRight"), "Ctrl+Alt+→");
  assert.equal(shortcutLabel("Ctrl-PageDown"), "Ctrl+PgDn");
});

import { expect } from "playwright/test";
import { desktopElectron as electron } from "./desktop-launch.mjs";
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,cp,rename,readFile,writeFile} from 'node:fs/promises';
import {fullSize,headlessArguments,isolatedEnvironment,menuCommand,packagedScreenshotArguments} from './desktop-window.mjs';
import {appReady,readinessReport,saved} from './app-readiness.mjs';
import path from 'node:path';
import os from 'node:os';
import { closeElectron } from "./desktop-window.mjs";
const data=await mkdtemp(path.join(os.tmpdir(),'omarkie-package-ui-')), profile=path.join(data,'profile'), folder=path.join(data,'插件文件夹');
const qa=process.env.OMARKIE_QA_DIR || path.join(data,'evidence');await mkdir(qa,{recursive:true});await mkdir(profile);
await cp(new URL('./fixtures/plugin-package',import.meta.url),folder,{recursive:true});
const env=await isolatedEnvironment({...process.env,OMARKIE_DATA_DIR:profile,OMARKIE_LANGUAGE:'zh'});delete env.ELECTRON_RUN_AS_NODE;delete env.OMARKIE_DEV_URL;
let app,page;const errors=[],checks=[];
const launch=async()=>{app=await electron.launch({...(process.env.OMARKIE_EXECUTABLE?{executablePath:process.env.OMARKIE_EXECUTABLE,args:packagedScreenshotArguments}:{args:[process.cwd(),...headlessArguments]}),env,timeout:30000});page=await app.firstWindow();page.on('pageerror',e=>errors.push(e.message));await fullSize(app,page);await expect(page.getByRole('button',{name:'travel-journal.md',exact:true})).toBeVisible({timeout:30_000});await appReady(app,page);};
const stop=async()=>{if(app){await app.evaluate(({app})=>app.exit(0)).catch(()=>{});await closeElectron(app).catch(()=>{});app=null;}};
const openPlugins=()=>menuCommand(page,'插件管理…',app);
const card=()=>page.locator('.plugin-card').filter({has:page.getByRole('heading',{name:'Package fixture',exact:true})});
try {
  await launch();
  await app.evaluate(({dialog},folder)=>{dialog.showOpenDialog=async(_window,options)=>{globalThis.packageDialogProperties=options.properties;return {canceled:false,filePaths:[folder]};};},folder);
  const file=path.join(profile,'Showcase','travel-journal.md'), original=await readFile(file,'utf8');
  await openPlugins();await page.getByRole('button',{name:'安装本地插件…',exact:true}).click();
  await page.getByRole('checkbox',{name:'我信任将要安装的插件源码',exact:true}).check();
  await page.getByRole('button',{name:'选择插件文件夹…',exact:true}).click();
  await expect(card()).toBeVisible();assert.deepEqual(await app.evaluate(()=>globalThis.packageDialogProperties),['openDirectory']);
  await expect(card().getByRole('checkbox')).not.toBeChecked();checks.push('Folder picker installs a real package disabled by default');
  await rename(folder,path.join(data,'source-relocated'));
  await card().getByRole('checkbox').check();await expect.poll(()=>page.evaluate(()=>window.packageProbe?.ticks || 0)).toBeGreaterThan(0);
  assert.equal(await page.evaluate(()=>window.packageProbe.cached),true);
  await expect.poll(()=>page.evaluate(()=>getComputedStyle(document.querySelector('.document-editor:not([hidden]) .rich-document')).getPropertyValue('--package-fixture').trim())).toBe('loaded');
  await saved(app,file,text=>text.includes('插件中文😀42'),async()=>{
    await card().getByRole('button',{name:'切换效果',exact:true}).click();
    await page.getByRole('dialog',{name:'插件管理',exact:true}).getByRole('button',{name:'完成',exact:true}).click();
  });
  await saved(app,file,original,()=>page.keyboard.press(process.platform==='darwin'?'Meta+z':'Control+z'));
  checks.push('Installed relative JS/JSON/CSS modules work after source removal; Unicode command undoes once');
  await openPlugins();await card().getByRole('checkbox').uncheck();await expect.poll(()=>card().locator('.plugin-toggle').textContent()).toContain('未启用');
  const ticks=await page.evaluate(()=>window.packageProbe.ticks);await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>window.packageProbe.ticks),ticks);
  assert.equal(await page.locator('style[data-plugin^="local-"]').count(),0);checks.push('Disabling removes styles and stops module timers');
  await page.screenshot({path:path.join(qa,'plugin-package.png')});await stop();await launch();await openPlugins();await expect(card()).toBeVisible();
  await card().getByRole('checkbox').check();await expect.poll(()=>page.evaluate(()=>window.packageProbe?.cached)).toBe(true);checks.push('Installed package and module loading survive restart without the original folder');
  await card().getByRole('checkbox').uncheck();assert.deepEqual(errors,[]);
  await writeFile(path.join(qa,'plugin-package-results.json'),JSON.stringify({platform:process.platform,checks,errors},null,2));
  for(const check of checks)console.log('PASS: '+check);
}catch(error){console.error(JSON.stringify(await readinessReport(app,page)));await page?.screenshot({path:path.join(qa,'plugin-package-failure.png')}).catch(()=>{});throw error;}
finally{await stop();}

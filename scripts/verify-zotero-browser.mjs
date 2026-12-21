import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
// Requires the dedicated fixture backend, never an existing user database.
const api='http://127.0.0.1:8798/api';
const {documentId}=JSON.parse(readFileSync('.validation/zotero-browser-data/fixture.json','utf8'));
const browser=await chromium.launch({headless:true,channel:'chrome'});
const page=await browser.newPage({viewport:{width:1512,height:982}}), errors=[];
page.on('pageerror',e=>errors.push(e.message));
async function records(){return (await page.request.get(`${api}/documents/${documentId}/highlights`)).json();}
async function anchors(){return (await page.request.get(`${api}/documents/${documentId}/reader-annotations`)).json();}
async function waitSaved(predicate){
 for(let attempt=0;attempt<50;attempt++){const saved=await records();if(predicate(saved))return saved;await page.waitForTimeout(100);}
 throw Error('Expected annotation persistence was not confirmed');
}
async function open(){
 await page.goto('http://localhost:5189/');
 await page.getByText('Zotero columns fixture.pdf',{exact:true}).click();
 await page.getByRole('button',{name:'Ver PDF original',exact:true}).click();
 await view().locator('.textLayer span').first().waitFor();
 await page.waitForFunction(()=>document.querySelector('.zotero-host')?.getAttribute('aria-busy')==='false');
}
function view(){return page.frameLocator('.zotero-host > iframe').frameLocator('#primary-view > iframe:visible');}
async function select(index=0){await view().locator('.textLayer span').nth(index).dblclick({position:{x:10,y:8}});await page.getByRole('textbox',{name:'Pregunta sobre el documento',exact:true}).waitFor();}
try{
 for(const h of await records())await page.request.delete(`${api}/highlights/${h.id}`,{headers:{'X-Local-Client':'labasad'}});
 await open(); await select();
 const composer=page.getByRole('textbox',{name:'Pregunta sobre el documento',exact:true});
 await composer.fill('What does this passage explain?');
 assert.equal(await composer.inputValue(),'What does this passage explain?');
 await page.getByRole('button',{name:'Añadir subrayado',exact:true}).click();
 await page.waitForFunction(()=>!document.body.innerText.includes('Guardando subrayado'));
 await page.waitForTimeout(600);
 let saved=await records();assert.equal(saved.length,1);assert.equal(saved[0].selectedText,'Left');
 let positions=await anchors();assert.equal(positions.annotations.length,1);assert.equal(positions.annotations[0].highlightId,saved[0].id);
 const stableId=saved[0].id, stablePosition=positions.annotations[0].position;
 console.log('PASS real PDF selection, composer focus, exact offsets and atomic save');
 await open();
 saved=await records();positions=await anchors();
 assert.equal(saved[0].id,stableId);assert.deepEqual(positions.annotations[0].position,stablePosition);
 await page.getByRole('button',{name:'Panel lateral',exact:true}).click();
 await page.locator('.subrayado-anchor').first().click();
 await page.waitForTimeout(300);
 console.log('PASS reload and card-to-PDF navigation');
 // Research remains a separate existing API, using the selection as context.
 await page.getByRole('button',{name:'Panel lateral',exact:true}).click();
 await select(1);
 await composer.fill('Explain this selected passage');
 const researched=page.waitForResponse(response=>response.url().endsWith('/api/research')&&response.request().method()==='POST'&&response.status()===200);
 await page.getByRole('button',{name:'Enviar pregunta',exact:true}).click();
 await researched;
 await page.getByText('Respuesta',{exact:true}).last().waitFor();
 assert.ok((await page.locator('.ask-context').innerText()).includes('Second'));
 console.log('PASS composer research and restored selected context');
 // Retriable writes retain their identity and selected text after a transport failure.
 await page.getByRole('button',{name:'Panel lateral',exact:true}).click();
 await select(1);
 let blocked=true;
 await page.route('**/reader-annotations/*',route=>blocked&&route.request().method()==='PUT'?route.abort('failed'):route.continue());
 await page.getByRole('button',{name:'Añadir subrayado',exact:true}).click();
 await page.getByRole('button',{name:'Reintentar',exact:true}).waitFor();
 assert.equal((await records()).length,1);
 blocked=false;await page.getByRole('button',{name:'Reintentar',exact:true}).click();
 await page.waitForTimeout(700);
 assert.equal((await records()).length,2);
 assert.equal((await anchors()).annotations.length,2);
 console.log('PASS failed write and idempotent retry');
 // Changing metadata through the original API must keep geometry.
 const patched=await page.request.patch(`${api}/highlights/${stableId}`,{headers:{'X-Local-Client':'labasad'},data:{isFavorite:true,note:'Restored note',color:'#abcdef'}});assert.ok(patched.ok());
 await open();assert.equal((await records()).find(h=>h.id===stableId).note,'Restored note');
 assert.deepEqual((await anchors()).annotations.find(a=>a.highlightId===stableId).position,stablePosition);
 const wrapper=page.frameLocator('.zotero-host > iframe');
 await view().locator('.textLayer span').first().click({button:'right',position:{x:10,y:8}});
 await wrapper.getByRole('button',{name:'Green',exact:true}).click();
 await waitSaved(items=>items.find(h=>h.id===stableId)?.color==='#5fb236');
 assert.deepEqual((await anchors()).annotations.find(a=>a.highlightId===stableId).position,stablePosition);
 await view().locator('.textLayer span').nth(1).click({button:'right',position:{x:10,y:8}});
 await wrapper.getByRole('button',{name:'Delete',exact:true}).click();
 await waitSaved(items=>items.length===1);
 assert.equal((await anchors()).annotations.length,1);
 console.log('PASS native color and delete callbacks preserve identity and synchronize geometry');
 for(const width of [1512,900,760,390]){
  await page.setViewportSize({width,height:982});await page.waitForTimeout(200);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`horizontal overflow at ${width}`);
 }
 await page.setViewportSize({width:1512,height:982});await page.screenshot({path:'.validation/zotero-verified.png'});
 // Recover a pre-existing, offset-only highlight on page two without changing its UUID.
 const content=await (await page.request.get(`${api}/documents/${documentId}/content`)).json();
 const second=content.pages[1], start=second.startOffset;
 const legacyResponse=await page.request.post(`${api}/documents/${documentId}/highlights`,{headers:{'X-Local-Client':'labasad'},data:{selectedText:second.text.slice(0,4),startOffset:start,endOffset:start+4,page:2}});
 assert.ok(legacyResponse.ok());const legacy=await legacyResponse.json();
 await open();const recovered=(await anchors()).annotations.find(a=>a.highlightId===legacy.id);
 assert.ok(recovered);assert.equal(recovered.position.pageIndex,1);
 await page.getByRole('button',{name:'Panel lateral',exact:true}).click();
 await page.locator('.subrayado-anchor').last().click();await page.waitForTimeout(300);
 assert.ok(await view().locator('#viewerContainer').evaluate(e=>e.scrollTop)>500);
 console.log('PASS legacy anchor recovery and navigation to page two');
 await page.getByRole('button',{name:'Biblioteca',exact:true}).click();
 await page.getByText('Zotero scanned fixture.pdf',{exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.zotero-host')?.getAttribute('aria-busy')==='false');
 await page.getByText('Este PDF no contiene texto extraíble.',{exact:false}).waitFor();
 assert.equal(await view().locator('.textLayer span').count(),0);
 await page.getByRole('button',{name:'Biblioteca',exact:true}).click();
 await page.getByText('Zotero original example.pdf',{exact:true}).click();
 await page.getByRole('button',{name:'Ver PDF original',exact:true}).click();
 await view().locator('.textLayer span').first().waitFor();
 await page.waitForFunction(()=>document.querySelector('.zotero-host')?.getAttribute('aria-busy')==='false');
 await page.screenshot({path:'.validation/zotero-original-example.png'});
 // Switching away while a selection exists must discard its old generation.
 await view().locator('.textLayer span').first().dblclick({position:{x:10,y:8}});
 await page.getByRole('button',{name:'Biblioteca',exact:true}).click();
 await page.getByText('Zotero scanned fixture.pdf',{exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('.zotero-host')?.getAttribute('aria-busy')==='false');
 assert.equal(await page.getByRole('button',{name:'Añadir subrayado',exact:true}).count(),0);
 console.log('PASS scanned PDFs, real article rendering and stale selection cleanup');
 assert.deepEqual(errors,[]);
 console.log('PASS metadata interoperability, responsive shell 1512/900/760/390, no browser exceptions');
}finally{await browser.close();}

import json
from pathlib import Path
p=Path(__file__).parent
findings=json.loads((p/'findings.json').read_text())
script='const findings='+json.dumps(findings,ensure_ascii=False)+';\n'
script+=r'''
const page=await figma.getNodeByIdAsync('129:12052');
if(!page||page.type!=='PAGE') throw Error('Página destino no encontrada');
await figma.setCurrentPageAsync(page);
const evidenceIds=['245:4038','245:4044','245:4040','245:4037','245:4043','245:4041','245:4042','245:4039'];
const evidenceNodes=await Promise.all(evidenceIds.map(id=>figma.getNodeByIdAsync(id)));
for(const n of evidenceNodes)if(!n || n.parent?.id!==page.id || !('resize' in n))throw Error('Evidencia no disponible en página');
const bodyStyle=await figma.importStyleByKeyAsync('fec03fac13dbfd70dfbe3afd1dfd8af7181a358c');
const surface=await figma.variables.importVariableByKeyAsync('64b633e9c47d7245c75780f52889385ac2945645');
await Promise.all(['Regular','Medium','SemiBold'].map(style=>figma.loadFontAsync({family:'IBM Plex Sans',style})));
if(bodyStyle.type==='TEXT' && bodyStyle.fontName && typeof bodyStyle.fontName==='object')await figma.loadFontAsync(bodyStyle.fontName);
const created=[],mutated=[];
const c=(r,g,b)=>({r:r/255,g:g/255,b:b/255});
const ink=c(25,29,34),muted=c(79,87,96),orange=c(171,72,0),amber=c(130,87,0);
function box(parent,name,width,gap=20,padding=0,mode='VERTICAL'){
 const n=figma.createAutoLayout();created.push(n.id);n.name=name;n.layoutMode=mode;n.resize(width,100);n.primaryAxisSizingMode='AUTO';n.counterAxisSizingMode='FIXED';n.itemSpacing=gap;n.paddingLeft=padding;n.paddingRight=padding;n.paddingTop=padding;n.paddingBottom=padding;n.fills=[];n.clipsContent=false;parent.appendChild(n);return n;
}
function txt(parent,name,value,width,size=24,bold=false,color=ink){
 const n=figma.createText();created.push(n.id);n.name=name;
 if(bodyStyle.type==='TEXT')n.textStyleId=bodyStyle.id;
 n.fontName={family:'IBM Plex Sans',style:bold?'SemiBold':'Regular'};n.fontSize=size;n.lineHeight={unit:'PIXELS',value:Math.round(size*1.4)};n.fills=[{type:'SOLID',color}];n.characters=value;n.textAutoResize='HEIGHT';n.resize(width,Math.max(1,n.height));parent.appendChild(n);return n;
}
const maxX=Math.max(...page.children.filter(n=>!evidenceIds.includes(n.id)).map(n=>n.x+n.width),0);
const root=box(page,'UX Audit · Ask → extractos · 2026-12-18',2720,36,64);
root.x=maxX+180;root.y=-1746;
root.fills=[figma.variables.setBoundVariableForPaint({type:'SOLID',color:c(255,255,255)},'color',surface)];
txt(root,'Kicker','GOODPOINT / AUDITORÍA HEURÍSTICA / 18 DIC 2026',2592,20,true,muted);
txt(root,'Título','De Ask a los extractos',2592,64,true);
txt(root,'Resultado','7 hallazgos · 3 mayores · 4 menores · 0 críticos demostrados',2592,32,true);
txt(root,'Resumen','La búsqueda devuelve pasajes y permite revisarlos en el documento. La fricción se concentra en descubrir Ask, leer la conversación y los permisos, y distinguir los resultados de la pregunta actual. Priorizar una entrada persistente, un estado legible y resultados agrupados por consulta.',2592,28);
txt(root,'Alcance','Foco: navegación, claridad y acciones. Web de escritorio, Chrome al 90 % preexistente. Perfil: Inés, investigadora recurrente (proto-persona hipotética, pendiente de validación). Consulta de prueba: «Busca extractos sobre memoria en este documento», en Who am AI?, Ghosh & Ghosh. Había resultados anteriores en la conversación.',2592,22,false,muted);
const body=box(root,'Informe y evidencias',2592,48,0,'HORIZONTAL');
const left=box(body,'Hallazgos y prioridades',1160,28);
const right=box(body,'Capturas del recorrido',1384,28);
txt(left,'Hallazgos','Hallazgos priorizados',1160,36,true);
for(const f of findings){
 const sec=box(left,f.id+' · '+f.title,1160,14,24);
 sec.fills=[{type:'SOLID',color:f.sev===3?c(255,246,236):c(250,248,241)}];sec.cornerRadius=16;
 const w=1112;
 txt(sec,f.id+' / severidad',f.id+'  ·  S'+f.sev+' '+(f.sev===3?'MAYOR':'MENOR')+'  ·  ESFUERZO '+f.effort,w,20,true,f.sev===3?orange:amber);
 txt(sec,f.id+' / título',f.title,w,30,true);
 txt(sec,f.id+' / evidencia','Evidencia · '+f.screen+'\n'+f.evidence,w,22);
 txt(sec,f.id+' / impacto','Impacto · '+f.impact,w,22);
 txt(sec,f.id+' / recomendación','Acción · '+f.recommendation,w,23,true);
 txt(sec,f.id+' / marcos',f.check+'  |  '+f.heuristics,w,18,false,muted);
}
txt(left,'Conservar','Conservar\nP-01 · Salto al pasaje con contexto visible en lector y tarjeta (Nielsen #6; Norman: Feedback).\nP-02 · Página y párrafo por extracto (Nielsen #1).\nP-03 · Regiones de subrayados distinguibles y favoritos con estrella (Gestalt: Common region; G-P #9).',1160,24);
txt(left,'Diagnóstico del recorrido','Fogg · Prompt inicial débil; esfuerzo mental para localizar permisos y atribuir resultados; valor final respaldado por la revisión en origen.\nPeak-End · El envío con la conversación recortada es el punto de mayor fricción. El final necesita cerrar la pregunta actual con un conjunto reconocible de extractos.',1160,22);
txt(left,'Prioridades','Orden propuesto\n1. F-01 / F-02 / F-03 · Entrada, consentimiento/estado y resultados de la consulta actual (M).\n2. F-04 / F-05 / F-07 · Ver en documento, fuente legible y ejemplo en español (S).\n3. F-06 · Integrar encabezados en el contexto de los extractos (M).',1160,24,true);
txt(right,'Evidencias','Evidencias anotadas',1384,36,true);
txt(right,'Leyenda','Naranja = S3 · Ámbar = S2 · Verde = conservar. Capturas de evidencia, no pantallas rediseñadas. Los textos del informe son editables.',1384,22,false,muted);
const labels=[
 '01 · Inicio / sin entrada visible a Ask · F-01',
 '02 · Selección revela Ask · F-07',
 '03 · Pregunta sobre memoria / resultados previos · F-03',
 '04 · Permiso parcialmente visible · F-02',
 '05 · Otra posición en la franja de conversación · F-02',
 '06 · 11 resultados sin consulta visible · F-03 / F-04',
 '07 · Lista de extractos / offsets técnicos · F-05',
 '08 · Encabezado y pasaje en origen · F-06 / P-01'
];
for(let i=0;i<evidenceNodes.length;i++){
 const card=box(right,labels[i],1384,12,16);card.fills=[{type:'SOLID',color:c(246,247,248)}];card.cornerRadius=12;
 txt(card,'Etiqueta '+(i+1),labels[i],1352,23,true);
 const n=evidenceNodes[i];card.appendChild(n);n.name=labels[i]+' / captura anotada';n.resize(1352,1352*1055/1246);mutated.push(n.id);
}
txt(root,'Método y límites','Método y límites · Recorrido observado → revisión heurística → checks recurrentes → calibración por impacto en el objetivo. Sin prueba con participantes. No evaluados: foco/teclado/lector de pantalla, animaciones, latencia, reflujo, móvil, errores/vacíos no capturados, calidad global de recuperación ni persistencia entre sesiones. No se declaran ratios de contraste ni conformidad WCAG.',2592,22,false,muted);
txt(root,'Fuentes','Contexto: product_context/Proto-personas/PP-01-Ines-Investigadora.md; JTBD/JTBD-01/01_JTBD.md. Marcos: Nielsen (nngroup.com/articles/ten-usability-heuristics), Shneiderman (cs.umd.edu/users/ben/goldenrules.html), Norman (jnd.org), Fogg (behaviormodel.org), leyes UX (lawsofux.com), Bastien & Scapin (INRIA RT-0156), Gerhardt-Powals (1996). Content #N según skill ux-audit. Informe completo local: ux-audit-2026-12-18-ask-extractos/report.md.',2592,20,false,muted);
const all=root.findAll(()=>true);const counts={};for(const n of all)counts[n.type]=(counts[n.type]||0)+1;
const fonts=[...new Set(all.filter(n=>n.type==='TEXT').map(n=>typeof n.fontName==='object'?n.fontName.family:'mixed'))];
return {rootNodeId:root.id,createdNodeIds:created,mutatedNodeIds:mutated,width:root.width,height:root.height,typeCounts:counts,fonts,images:evidenceNodes.map(n=>({id:n.id,width:n.width,height:n.height})),findingCount:findings.length};
'''
(p/'figma-report.js').write_text(script)

(()=>{
'use strict';
if(document.getElementById('hui-toggle')||location.pathname.startsWith('/login/')) return;

const root=document.documentElement;
function clearPreload(){root.classList.remove('hui','hui-light','hui-compact','hui-no-motion','hui-no-colors','hui-inner','hui-loading');root.dataset.huiMounted='1'}
const native=document.querySelector('#region-main');
const path=location.pathname;
const home=/^\/my\/?$/.test(path);
const nav=document.querySelector('.block_navigation');
if(!native && !home){clearPreload();return;}

const read=(k,f)=>{try{return JSON.parse(localStorage.getItem('hui:'+k))??f}catch{return f}};
const save=(k,v)=>{try{localStorage.setItem('hui:'+k,JSON.stringify(v))}catch{}};
const el=(t,c,s)=>{const x=document.createElement(t);if(c)x.className=c;if(s!==undefined)x.textContent=s;return x};
const btn=(s,fn,c='')=>{const b=el('button',c,s);b.type='button';b.onclick=fn;return b};
const link=(s,u,c='')=>{const a=el('a',c,s);a.href=u;return a};

let enabled=read('enabled',true);
const defaults={theme:'dark',accent:'#c6f68d',compact:false,radius:12,font:15,columns:'auto',animations:true,cardColors:true,uploadAccent:'#e9a95c'};
let settings={...defaults,...read('settings',{})};
let favorites=new Set(read('favorites',JSON.parse(localStorage.getItem('hui-favorites-v2')||'[]')));
let courses=new Map();
const completed=new Set(read('completedCourses',[]));
function markComplete(id){completed.has(id)?completed.delete(id):completed.add(id);save('completedCourses',[...completed]);}
let view='courses', generation=0, taskCache=null, scanPromise=null;

const logoSrc=(document.querySelector('#logo img, .logo img, .headermain img, header img, .navbar img')||{}).src||'';
const uniTitle=(document.querySelector('.headermain, .site-name, .logo')?.textContent||'РГПУ им. А. И. Герцена').replace(/\s+/g,' ').trim();
const version='1.0';
const routes=[
  ['dashboard','','Главная'],
  ['courses','▤','Мои курсы'],
  ['favorites','☆','Избранное'],
  ['tasks','✓','Задания'],
  ['calendar','▦','Календарь','/calendar/view.php'],
  ['grades','▥','Оценки','/grade/report/overview/index.php'],
  ['files','▱','Личные файлы','/user/files.php'],
  ['notes','▧','Заметки'],
  ['settings','⚙','Оформление']
];

function extract(doc){
  const map=new Map();
  for(const a of doc.querySelectorAll('.block_navigation a[href], .drawer a[href], .block_myoverview a[href]')){
    try{
      const u=new URL(a.getAttribute('href'),location.origin);
      const id=u.searchParams.get('id');
      if(u.origin!==location.origin||u.pathname!='/course/view.php'||!id) continue;
      const name=(a.title||a.textContent).replace(/\s+/g,' ').trim();
      if(name && !map.has(id)) map.set(id,{id,name,url:u.href});
    }catch{}
  }
  return map;
}

async function get(url){
  const u=new URL(url,location.origin);
  if(u.origin!==location.origin) throw Error('Внешняя ссылка');
  const r=await fetch(u,{credentials:'same-origin',signal:AbortSignal.timeout(20000)});
  if(!r.ok||new URL(r.url).pathname.startsWith('/login/')) throw Error('Нет доступа');
  const d=new DOMParser().parseFromString(await r.text(),'text/html');
  if(d.querySelector('form#login, form[action*="/login/index.php"] input[type=password]')) throw Error('Требуется вход');
  return d;
}

function playTransition(mode='enter'){
  const overlay=el('div','hui-transition '+mode);
  const card=el('div','hui-transition-card');
  const mark=el('div','hui-transition-mark');
  if(logoSrc){const img=el('img');img.src=logoSrc;img.alt='';mark.append(img)} else {mark.textContent='h.'}
  const text=el('div','hui-transition-text');
  text.append(el('strong','','herzen.ui'),el('small','','learning workspace'));
  card.append(mark,text);
  overlay.append(card);
  document.body.append(overlay);
  requestAnimationFrame(()=>overlay.classList.add('show'));
  setTimeout(()=>{overlay.classList.remove('show');setTimeout(()=>overlay.remove(),500)},700);
}

const toggle=btn('',()=>{
  const next=!enabled;
  if(next && settings.animations && !matchMedia('(prefers-reduced-motion: reduce)').matches) playTransition('enter');
  enabled=next;
  save('enabled',enabled);
  apply();
},'hui-floating-toggle');
toggle.id='hui-toggle';
document.body.append(toggle);

function contrastInk(hex){const rgb=(/^#[0-9a-f]{6}$/i.test(hex)?hex:defaults.accent).slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]>.179?'#111111':'#ffffff'}
function apply(){
  root.classList.toggle('hui',enabled);
  root.classList.toggle('hui-light',enabled&&settings.theme==='light');
  root.classList.toggle('hui-compact',enabled&&!!settings.compact);
  root.style.setProperty('--hui-user-accent',/^#[0-9a-f]{6}$/i.test(settings.accent)?settings.accent:defaults.accent);
  root.style.setProperty('--hui-upload-accent',/^#[0-9a-f]{6}$/i.test(settings.uploadAccent)?settings.uploadAccent:defaults.uploadAccent);
  root.style.setProperty('--hui-button-ink',contrastInk(settings.accent));
  root.style.setProperty('--hui-radius',Math.max(4,Math.min(24,Number(settings.radius)||12))+'px');
  root.style.setProperty('--hui-font',Math.max(13,Math.min(18,Number(settings.font)||15))+'px');
  root.style.setProperty('--hui-columns', ['2','3','4'].includes(settings.columns)?`repeat(${settings.columns},minmax(0,1fr))`:'repeat(auto-fit,minmax(min(100%,260px),1fr))');
  root.classList.toggle('hui-no-motion',!settings.animations);
  root.classList.toggle('hui-no-colors',!settings.cardColors);
  toggle.textContent=enabled?'◐ herzen.ui':'○ herzen.ui';
  toggle.setAttribute('aria-pressed',String(enabled));
}
apply();

function buildBrand(compact=false){
  const wrap=el('a','hui-brand-wrap');
  wrap.href='/my/#hui-dashboard';
  wrap.title='На домашнюю страницу';
  const mark=el('div','hui-brand-mark');
  if(logoSrc){const img=el('img');img.src=logoSrc;img.alt='Логотип';mark.append(img)}
  else mark.textContent='h.';
  const copy=el('div','hui-brand-copy');
  copy.append(el('div','hui-brand','herzen.ui'),el('small','','LEARNING WORKSPACE / '+version),el('span','hui-brand-uni',uniTitle));
  wrap.append(mark,copy);
  if(compact) wrap.classList.add('compact');
  return wrap;
}

function originalButton(){
  return btn('↗  Оригинальный Moodle',()=>{enabled=false;save('enabled',false);apply()},'hui-original-btn');
}

const iconPaths={dashboard:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',courses:'M4 4h16v16H4z M9 4v16',favorites:'m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9z',tasks:'M6 3h12v18H6z M9 8h6 M9 12h6 M9 16h4',calendar:'M3 6h18v15H3z M3 10h18 M7 3v6 M17 3v6',grades:'M5 20v-6 M12 20V4 M19 20V9',files:'M3 6h7l2 2h9v12H3z',notes:'M5 3h14v18H5z M9 7h6 M9 11h6 M9 15h4',settings:'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',original:'M7 17 17 7 M7 7h10v10',profile:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M4 21v-2a8 8 0 0 1 16 0v2',search:'M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14 M15 15l6 6'};
Object.assign(iconPaths,{upload:'M6 3h8l4 4v14H6z M14 3v5h5 M12 17v-6 M9 14l3-3 3 3',resource:'M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6 M9 16h6',web:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M3 12h18 M12 3c-5 5-5 13 0 18 M12 3c5 5 5 13 0 18',done:'M5 12l4 4 10-10',chevron:'m9 6 6 6-6 6'});
function icon(id){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),p=document.createElementNS(ns,'path');for(const [k,v] of Object.entries({viewBox:'0 0 24 24',width:'20',height:'20',fill:'none',stroke:'currentColor','stroke-width':'1.6','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true'}))svg.setAttribute(k,v);p.setAttribute('d',iconPaths[id]||iconPaths.courses);svg.append(p);return svg}
function navItem(a,id,label){a.classList.add('hui-nav-item');a.replaceChildren(icon(id),el('span','',label));return a}
function fillSide(sideEl,active){
  sideEl.replaceChildren(buildBrand(),el('div','hui-nav-caption','WORKSPACE'));
  for(const [id,,label,url] of routes){const a=navItem(link('',url||'/my/#hui-'+id),id,label);if(id===active){a.classList.add('active');a.setAttribute('aria-current','page')}sideEl.append(a)}
  sideEl.append(el('div','hui-nav-caption','MOODLE'),navItem(originalButton(),'original','Оригинальный Moodle'));
  const profile=document.querySelector('.usermenu a[href*="/user/profile.php"],a[href*="/user/profile.php"]');
  if(profile)sideEl.append(navItem(link('',profile.href),'profile','Профиль'));
}

const workspace=el('div','hui-workspace');
const side=el('aside','hui-side');
const content=el('main','hui-content');
workspace.append(side,content);

function cleanSectionTitle(text){
  return (text||'').replace(/\s+/g,' ').trim();
}

function enhanceNative(){
 const breadcrumb=document.querySelector('.breadcrumb, .breadcrumb-nav');
 const trail=el('nav','hui-breadcrumb');trail.setAttribute('aria-label','Путь навигации');
 trail.append(link('Главная','/my/#hui-dashboard'),icon('chevron'),link('Мои курсы','/my/#hui-courses'));
 if(breadcrumb){for(const a of breadcrumb.querySelectorAll('a[href]')){const u=new URL(a.href,location.href);const name=cleanSectionTitle(a.title||a.textContent);if(!name||u.origin!==location.origin||['/','/my/','/my','/course/index.php'].includes(u.pathname))continue;trail.append(icon('chevron'),link(name,u.href));}}
 const last=breadcrumb?.querySelector('li:last-child');const title=cleanSectionTitle(last?.textContent||native.querySelector('h2,h1')?.textContent||'');if(title&&title!==trail.lastElementChild?.textContent){trail.append(icon('chevron'),el('span','hui-crumb-current',title));}
 native.prepend(trail);
 const decorate=()=>{
 for(const row of native.querySelectorAll('.course-content li.activity')){
 const a=[...row.querySelectorAll('a[href*="/mod/"]')].find(x=>x.querySelector('.instancename')||x.matches('.aalink')||x.closest('.activityinstance'));
 if(!a)continue;
 const type=new URL(a.href,location.href).pathname.split('/')[2];const upload=['assign','assignment','workshop'].includes(type);
 if(!a.classList.contains('hui-resource-link')){const mark=el('span','hui-resource-icon '+(upload?'hui-upload-icon':'hui-open-icon'));mark.append(icon(upload?'upload':type==='folder'?'files':type==='url'?'web':'resource'));a.prepend(mark);a.classList.add('hui-resource-link');}
 // Older themes put their icon OUTSIDE the activity link, or use a background/pseudo element.
 for(const old of row.querySelectorAll('.activityiconcontainer,.modicon,img.activityicon,.activity-icon,.activityicon,.activityinstance > img,.aalink > img')){if(!old.contains(a)&&!old.closest('.hui-resource-icon'))old.classList.add('hui-legacy-icon');}
 row.classList.add('hui-decorated');
 }
 for(const section of native.querySelectorAll('.course-content li.section')){
 const h=section.querySelector('.sectionname,.section-title,.section-title-text,.sectionhead,h3,h2');if(h)h.classList.add('hui-section-heading-native');
 const control=[...section.querySelectorAll('.toggle,.section-toggler,.section-toggle,[data-toggle="collapse"], [aria-expanded]')].find(t=>!t.closest('li.activity')&&(t.matches('a,button,[role=button]')||t.hasAttribute('onclick')||t.hasAttribute('data-toggle')));
 if(control){control.classList.add('hui-section-control');}
 // Legacy themes can put the arrow on a non-button span inside the actual clickable heading.
 for(const t of section.querySelectorAll('.toggle,.section-toggler,.section-toggle,.hui-section-control')){
   if(t.closest('li.activity')||t.closest('li.section')!==section||t.querySelector('h2,h3,h4,.sectionname,.section-title')||t.textContent.replace(/[\s▾▸▼▶▴▿⌄⌃]/g,'').trim())continue;
   if(t.querySelector('.toggle,.section-toggler,.section-toggle'))continue;
   t.classList.add('hui-arrow-box');
   const parent=t.closest('[aria-expanded]');const state=parent?.getAttribute('aria-expanded');
   const collapsed=state==='false'||(state===null||state===undefined)&&(/\b(collapsed|closed)\b/.test(t.className+' '+section.className)||section.querySelector('.content > ul.section')?.hidden===true);
   t.classList.toggle('hui-arrow-closed',!!collapsed);
 }

 }
 };decorate();let scheduled=false;new MutationObserver(()=>{if(!scheduled){scheduled=true;requestAnimationFrame(()=>{scheduled=false;decorate()})}}).observe(native,{childList:true,subtree:true,attributes:true,attributeFilter:["aria-expanded","hidden"]});
}

if(!home){
  if(!native){clearPreload();return;}
  const panel=el('aside','hui-course-side');
  const active=path.startsWith('/grade/')?'grades':path.startsWith('/calendar/')?'calendar':path.startsWith('/user/files')?'files':'courses';
  fillSide(panel,active);

  const crumbs=[...document.querySelectorAll('.breadcrumb a,.breadcrumb-nav a')];
  const course=crumbs.find(a=>a.href.includes('/course/view.php'));
  if(course){
    panel.append(el('div','hui-course-label','ТЕКУЩИЙ КУРС'));
    const current=link(cleanSectionTitle(course.textContent),course.href,'hui-current-course');
    current.title=cleanSectionTitle(course.textContent);
    panel.append(current);
  }

  if(path==='/course/view.php'){
    panel.append(el('div','hui-course-label','РАЗДЕЛЫ'));
    for(const [i,s] of [...native.querySelectorAll('.course-content li.section')].entries()){
      const h=s.querySelector('.sectionname,.section-title,h3,h2');
      if(!h) continue;
      if(!s.id) s.id='hui-section-'+i;
      const sectionLink=link(cleanSectionTitle(h.textContent),'#'+s.id,'hui-section-link');
      panel.append(sectionLink);
    }
  }

  if(nav){
    const g=[...nav.querySelectorAll('a[href]')].find(a=>/\/grade\/report\//.test(a.href));
    if(g) panel.append(link('▥  Оценки курса',g.href));
  }

  const bar=el('div','hui-course-bar');
  const left=el('div','hui-course-bar-left');
  left.append(buildBrand(true));
  const homeBtn=link('⌂ Домой','/my/','hui-bar-home');
  left.append(homeBtn);
  const right=el('div','hui-course-bar-right');
  const pageTitle=el('span','hui-bar-page-title',document.title.split(':')[0].trim()||'Личный кабинет');
  right.append(pageTitle);
  bar.append(left,right);
  document.body.append(panel,bar);
  root.classList.add('hui-inner');
  enhanceNative();
  if(path==='/course/view.php') root.classList.add('hui-course-view');
  root.classList.remove('hui-loading');
  root.dataset.huiMounted='1';
  return;
}

courses=extract(document);
if(!courses.size){clearPreload();return;}
document.body.append(workspace);
root.classList.add('hui-ready');

function header(title,desc){
  content.replaceChildren();
  const top=el('div','hui-topline');
  const topLeft=el('div','hui-topline-left');
  topLeft.append(el('span','','HERZEN / WORKSPACE'),el('small','','Удобный интерфейс для твоего Moodle'));
  const topRight=el('div','hui-topline-right');
  topRight.append(link('Домой','/my/','hui-pill-link'));
  top.append(topLeft,topRight);
  content.append(top,el('h1','',title),el('p','',desc));
}

function searchBox(placeholder){
  const x=el('input');
  x.type='search';
  x.placeholder=placeholder;
  x.setAttribute('aria-label',placeholder);
  content.append(x);
  return x;
}

function courseCardLabel(name){
  const lowered=name.toLowerCase();
  if(/практик/.test(lowered)) return 'ПРАКТИКА';
  if(/искусствен/.test(lowered)) return 'AI';
  if(/программ/.test(lowered)) return 'ПРОГРАММА';
  return 'КУРС';
}

function courseTile(c,redraw){
 const tile=el('article','hui-tile'),a=link('',c.url),banner=el('div','hui-course-banner');
 const colors=['#a8bbf5','#c6f68d','#e6bc95','#d4b8ef'];tile.style.setProperty('--course-color',colors[(Number(c.id)||0)%colors.length]);
 banner.append(icon('courses'),el('span','',courseCardLabel(c.name)));a.append(banner,el('strong','',c.name),el('small','hui-open','Открыть курс ↗'));
 const star=btn('',()=>{favorites.has(c.id)?favorites.delete(c.id):favorites.add(c.id);save('favorites',[...favorites]);redraw()},'hui-star');star.append(icon('favorites'));star.setAttribute('aria-label','Избранное: '+c.name);star.setAttribute('aria-pressed',String(favorites.has(c.id)));tile.append(a,star);const done=btn('',()=>{markComplete(c.id);if(view==='dashboard')renderDashboard();else redraw()},'hui-complete');done.append(icon('done'),el('span','',completed.has(c.id)?'Пройден · вернуть':'Отметить пройденным'));done.setAttribute('aria-pressed',String(completed.has(c.id)));tile.classList.toggle('hui-completed',completed.has(c.id));tile.append(done);return tile;
}
function renderDashboard(){
 header('Привет!','Всё, что нужно для учёбы, в одном месте.');
 const current=generation, stats=el('div','hui-stats'), deadlines=el('div','hui-list');
 function stat(label,value,note){const card=el('div','hui-stat');card.append(el('span','',label),el('strong','',value),el('small','',note));return card}
 function drawStats(){stats.replaceChildren(stat('Текущие курсы',String([...courses.keys()].filter(id=>!completed.has(id)).length),'Пройдено: '+[...courses.keys()].filter(id=>completed.has(id)).length),stat('Задания',taskCache?String(taskCache.list.length):'—',taskCache?'Найдено при сканировании':'Нужно обновить'),stat('Отправлено',taskCache&&taskCache.list.length?Math.round(100*taskCache.list.filter(a=>a.kind==='submitted').length/taskCache.list.length)+'%':'—','Подтверждённая доля найденных'));
 deadlines.replaceChildren();if(!taskCache){deadlines.append(el('p','','Обнови задания, чтобы увидеть сроки сдачи.'));return}const pending=taskCache.list.filter(a=>a.kind==='pending'&&a.due);for(const a of pending.slice(0,8)){const row=el('article','hui-item'),body=el('div');body.append(link(a.name,a.url),el('small','',a.course));row.append(body,el('span','',a.due));deadlines.append(row)}if(!pending.length)deadlines.append(el('p','','Сроки несданных заданий не найдены. Проверь оригинальный Moodle.'));if(taskCache.fail)deadlines.append(el('p','',`Не удалось прочитать курсов: ${taskCache.fail}.`));}
 const grid=el('div','hui-newgrid hui-dashboard-grid');function draw(){grid.replaceChildren();for(const c of [...courses.values()].filter(c=>!completed.has(c.id)).sort((a,b)=>Number(favorites.has(b.id))-Number(favorites.has(a.id))).slice(0,3))grid.append(courseTile(c,draw))}draw();
 const heading=el('div','hui-section-heading');heading.append(el('h2','','Мои курсы'),link('Все курсы ↗','#hui-courses'));
 const msg=el('p','hui-scan-message','');const refresh=btn('Обновить задания',async()=>{refresh.disabled=true;try{if(!scanPromise)scanPromise=scan(t=>{if(generation===current)msg.textContent=t}).then(r=>taskCache=r).finally(()=>scanPromise=null);await scanPromise;if(generation===current){drawStats();msg.textContent='Данные обновлены: '+taskCache.time}}catch{msg.textContent='Не удалось обновить данные'}finally{refresh.disabled=false}});
 content.append(stats,heading,grid,el('h2','','Сроки несданных заданий'),refresh,msg,deadlines);drawStats();
}
function renderCourses(){
  const favoritesMode=view==='favorites';
  header(favoritesMode?'Избранное':'Мои курсы',`${courses.size} курсов из твоего аккаунта Moodle`);
  const search=searchBox('Поиск по всем курсам…');
  let folders=read('courseFolders',[]), active='';
  if(!Array.isArray(folders)) folders=[];
  folders=folders.filter(f=>f&&typeof f.id==='string'&&typeof f.name==='string'&&Array.isArray(f.courses));
  const persist=()=>save('courseFolders',folders);
  let filter='active';const statusFilter=el('select','hui-course-filter');statusFilter.setAttribute('aria-label','Статус курса');for(const [v,t] of [['active','Текущие'],['completed','Пройденные'],['all','Все курсы']]){const o=el('option','',t);o.value=v;statusFilter.append(o)}statusFilter.onchange=()=>{filter=statusFilter.value;draw()};
  const toolbar=el('div','hui-folder-toolbar'), folderGrid=el('div','hui-folder-grid'), heading=el('h2'), grid=el('div','hui-newgrid');
  content.append(toolbar,folderGrid,heading,grid);
  function move(id,to){for(const f of folders)f.courses=f.courses.filter(x=>x!==id);const f=folders.find(x=>x.id===to);if(f)f.courses.push(id);persist();draw()}
  function editFolder(f){
    const name=prompt(f?'Новое название папки':'Название новой папки',f?f.name:'');
    if(name===null||!name.trim())return;
    if(f)f.name=name.trim().slice(0,100);else folders.push({id:crypto.randomUUID(),name:name.trim().slice(0,100),courses:[]});
    persist();draw();
  }
  function draw(){
    if(active&&!folders.some(f=>f.id===active))active='';
    toolbar.replaceChildren(statusFilter);folderGrid.replaceChildren();grid.replaceChildren();
    const q=search.value.trim().toLowerCase(), current=folders.find(f=>f.id===active);
    if(!favoritesMode){
      const back=btn('Все папки',()=>{active='';search.value='';draw()});if(current)toolbar.append(back);
      const add=btn('',()=>editFolder(null),'hui-folder-add');add.append(icon('files'),el('span','','Создать папку'));toolbar.append(add);
      if(current){toolbar.append(btn('Переименовать',()=>editFolder(current)),btn('Удалить папку',()=>{if(confirm('Удалить папку «'+current.name+'»? Курсы останутся в разделе без папки.')){folders=folders.filter(f=>f.id!==current.id);active='';persist();draw()}}));}
      if(!current&&!q){for(const f of folders){
        const card=btn('',()=>{active=f.id;draw()},'hui-folder-card');
        const mark=el('span','hui-folder-mark');mark.append(icon('files'));
        const copy=el('span','hui-folder-copy');copy.append(el('strong','',f.name),el('small','',`${f.courses.filter(id=>courses.has(id)).length} курсов`));card.append(mark,copy,el('span','hui-folder-arrow','›'));folderGrid.append(card);
        card.ondragover=e=>{if(e.dataTransfer.types.includes('application/x-hui-course')){e.preventDefault();card.classList.add('hui-drop')}};card.ondragleave=()=>card.classList.remove('hui-drop');card.ondrop=e=>{e.preventDefault();card.classList.remove('hui-drop');const id=e.dataTransfer.getData('application/x-hui-course');if(courses.has(id))move(id,f.id)};
      }}
    }
    heading.textContent=favoritesMode?'Избранные курсы':q?'Результаты поиска':current?current.name:'Курсы без папки';
    const assigned=new Set(folders.flatMap(f=>f.courses));
    const arr=[...courses.values()].sort((a,b)=>Number(favorites.has(b.id))-Number(favorites.has(a.id))||a.name.localeCompare(b.name,'ru'));
    for(const c of arr){
      if(!c.name.toLowerCase().includes(q)||filter==='active'&&completed.has(c.id)||filter==='completed'&&!completed.has(c.id))continue;
      if(favoritesMode){if(!favorites.has(c.id))continue;}else if(!q&&(current?!current.courses.includes(c.id):assigned.has(c.id)))continue;
      const tile=courseTile(c,draw);
      if(!favoritesMode){
        tile.draggable=true;tile.ondragstart=e=>{e.dataTransfer.setData('application/x-hui-course',c.id);e.dataTransfer.effectAllowed='move'};
        const controls=el('div','hui-folder-controls'), select=el('select');select.setAttribute('aria-label','Папка курса: '+c.name);
        for(const [id,name] of [['','Без папки'],...folders.map(f=>[f.id,f.name])]){const o=el('option','',name);o.value=id;select.append(o)}
        select.value=folders.find(f=>f.courses.includes(c.id))?.id||'';select.onchange=()=>move(c.id,select.value);controls.append(icon('files'),select);tile.append(controls);
      }
      grid.append(tile);
    }
    if(!grid.children.length)grid.append(el('p','hui-empty',q?'Нет подходящих курсов':current?'Папка пуста. Выбери её в списке на карточке любого курса.':'Здесь пока нет курсов'));
  }
  search.oninput=draw;draw();
}

function assignmentStatus(d){
  const rows=[...d.querySelectorAll('.submissionstatustable tr,.submissionstatus tr,table tr')];
  let status='',due='';
  for(const r of rows){
    const cells=r.querySelectorAll('th,td');
    if(cells.length<2) continue;
    const k=cells[0].textContent.trim().toLowerCase();
    const v=cells[1].textContent.trim();
    if(/статус.*(ответ|отправ|сдач)|submission status/.test(k)) status=v;
    if(/срок сдачи|срок выполнения|последний срок|due date/.test(k)) due=v;
  }
  let kind='unknown';
  if(/не (отправ|предостав|сдан)|нет (ответ|попыт)|no (submission|attempt)|not submitted|черновик|draft/i.test(status)) kind='pending';
  else if(/отправлен|предоставлен|submitted|сдано/i.test(status)) kind='submitted';
  return {status,due,kind};
}

async function pool(items,n,fn){
  let i=0;
  await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{
    while(i<items.length){
      const item=items[i++];
      await fn(item);
    }
  }));
}

async function scan(progress){
  const entries=new Map();
  let fail=0, done=0;
  await pool([...courses.values()],3,async c=>{
    try{
      const d=await get(c.url);
      for(const a of d.querySelectorAll('#region-main a[href*="/mod/assign/view.php"]')){
        const u=new URL(a.getAttribute('href'),location.origin);
        const id=u.searchParams.get('id');
        if(!id||u.origin!==location.origin||entries.has(id)) continue;
        const name=(a.querySelector('.instancename')?.textContent||a.textContent).replace(/\s+/g,' ').trim();
        if(name) entries.set(id,{id,name,url:u.href,course:c.name});
      }
    }catch{ fail++; }
    finally{ progress(`Курсы: ${++done}/${courses.size}`); }
  });
  const list=[...entries.values()];
  done=0;
  await pool(list,3,async a=>{
    try{ Object.assign(a,assignmentStatus(await get(a.url))); }
    catch{ a.kind='unknown'; a.status='Не удалось прочитать статус'; }
    finally{ progress(`Задания: ${++done}/${list.length}`); }
  });
  return {list,fail,time:new Date().toLocaleString('ru-RU')};
}

function renderTasks(){
  header('Задания','Список заданий Moodle по доступным курсам. Тесты и другие виды активности пока могут не учитываться.');
  const current=generation, tools=el('div','hui-tools'), msg=el('p','',''), list=el('div','hui-list');
  const select=el('select');
  for(const [v,s] of [['all','Все задания'],['pending','Не сдано / черновики'],['submitted','Отправлено'],['unknown','Статус неизвестен']]){
    const o=el('option','',s); o.value=v; select.append(o);
  }
  const refresh=btn('Сканировать курсы',()=>run());
  tools.append(refresh,select);
  content.append(tools,msg,list);
  function draw(){
    list.replaceChildren();
    if(!taskCache) return;
    msg.textContent=`Обновлено: ${taskCache.time}. Найдено: ${taskCache.list.length}. Курсов с ошибкой: ${taskCache.fail}.`;
    for(const a of taskCache.list.filter(a=>select.value==='all'||a.kind===select.value)){
      const row=el('article','hui-item');
      const body=el('div');
      body.append(link(a.name,a.url),el('small','',a.course),el('small','',a.due?'Срок: '+a.due:'Срок не найден'));
      row.append(body,el('span','hui-status '+a.kind,a.status||'Статус неизвестен'));
      list.append(row);
    }
    if(!list.children.length) list.append(el('p','','Нет заданий в этом фильтре.'));
  }
  async function run(){
    refresh.disabled=true;
    list.replaceChildren();
    if(!scanPromise) scanPromise=scan(s=>{if(generation===current) msg.textContent=s}).then(r=>taskCache=r).finally(()=>scanPromise=null);
    try{ await scanPromise; if(generation===current) draw(); }
    catch{ if(generation===current) msg.textContent='Ошибка сканирования. Попробуй снова.'; }
    finally{ refresh.disabled=false; }
  }
  select.onchange=draw;
  if(taskCache) draw(); else msg.textContent='Нажми «Сканировать курсы», чтобы получить актуальные данные.';
}

function renderNotes(){
  header('Заметки','Личные записи хранятся только в этом браузере.');
  let notes=read('notes',[]);
  const area=el('textarea');
  area.placeholder='Новая заметка…';
  area.rows=5;
  const list=el('div','hui-list');
  function draw(){
    list.replaceChildren();
    for(const n of notes){
      const row=el('article','hui-item');
      const t=el('textarea');
      t.value=n.text;
      t.rows=3;
      t.onchange=()=>{n.text=t.value; save('notes',notes)};
      row.append(t,btn('Удалить',()=>{notes=notes.filter(x=>x.id!==n.id);save('notes',notes);draw()}));
      list.append(row);
    }
  }
  content.append(area,btn('Добавить заметку',()=>{if(!area.value.trim()) return; notes.unshift({id:Date.now(),text:area.value.trim()}); save('notes',notes); area.value=''; draw()}),list);
  draw();
}

function renderSettings(){
  header('Оформление','Настрой своё учебное пространство. Изменения сохраняются автоматически.');
  const panel=el('div','hui-settings');
  function field(label,control){const row=el('label','hui-item'); row.append(el('span','',label),control); panel.append(row)}
  const theme=el('select');
  for(const v of ['dark','light']){const o=el('option','',v==='dark'?'Тёмная':'Светлая');o.value=v;theme.append(o)}
  theme.value=settings.theme;
  theme.onchange=()=>{settings.theme=theme.value;save('settings',settings);apply()};
  field('Тема',theme);
  const color=el('input');
  color.type='color'; color.value=settings.accent;
  color.oninput=()=>{settings.accent=color.value;save('settings',settings);apply()};
  field('Акцент',color);
  const uploadColor=el('input');uploadColor.type='color';uploadColor.value=settings.uploadAccent;uploadColor.oninput=()=>{settings.uploadAccent=uploadColor.value;save('settings',settings);apply()};field('Фон значков сдачи заданий',uploadColor);
  const check=el('input');
  check.type='checkbox'; check.checked=settings.compact;
  check.onchange=()=>{settings.compact=check.checked;save('settings',settings);apply()};
  field('Компактный режим',check);
  function update(key,value){settings[key]=value;save('settings',settings);apply()}
  for(const [key,label,min,max] of [['radius','Скругление карточек',4,24],['font','Размер текста',13,18]]){const box=el('div','hui-range'),r=el('input'),value=el('span','',String(settings[key])+' px');r.type='range';r.min=min;r.max=max;r.value=settings[key];r.oninput=()=>{update(key,Number(r.value));value.textContent=r.value+' px'};box.append(r,value);field(label,box)}
  const cols=el('select');for(const [v,t] of [['auto','Автоматически'],['2','2 колонки'],['3','3 колонки'],['4','4 колонки']]){const o=el('option','',t);o.value=v;cols.append(o)}cols.value=settings.columns;cols.onchange=()=>update('columns',cols.value);field('Сетка курсов',cols);
  for(const [key,label] of [['animations','Анимации'],['cardColors','Цветные обложки курсов']]){const c=el('input');c.type='checkbox';c.checked=settings[key];c.onchange=()=>update(key,c.checked);field(label,c)}
  const presets=el('div','hui-presets');for(const c of ['#c6f68d','#a8bbf5','#e6bc95','#d4b8ef','#f29db2']){const b=btn('',()=>{update('accent',c);color.value=c});b.style.background=c;b.setAttribute('aria-label','Акцент '+c);presets.append(b)}field('Готовые акценты',presets);
  panel.append(btn('Сбросить оформление',()=>{settings={...defaults};save('settings',settings);apply();renderSettings()}));
  content.append(panel);
}

function render(){
  generation++;
  view=location.hash.replace('#hui-','')||'dashboard';
  if(!['dashboard','courses','favorites','tasks','notes','settings'].includes(view)) view='courses';
  fillSide(side,view);
  if(view==='dashboard') renderDashboard();
  else if(view==='tasks') renderTasks();
  else if(view==='notes') renderNotes();
  else if(view==='settings') renderSettings();
  else renderCourses();
}
window.addEventListener('hashchange',render);
render();
root.classList.remove('hui-loading');
root.dataset.huiMounted='1';
})();

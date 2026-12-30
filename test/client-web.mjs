const NAV = [["/home", "Home", "主页"], ["/notifications", "Notifications", "通知"], ["/i/chat", "Chat", "聊天"], ["/i/bookmarks", "Bookmarks", "书签"], ["/inkks", "Profile", "资料"]];
// Like X's: these navigations get a cached page saying DENY, without reaching the network.
const SW = `self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(clients.claim()));self.addEventListener("fetch",(e)=>{const u=new URL(e.request.url);if(e.request.mode==="navigate"&&["/notifications","/inkks"].includes(u.pathname)&&!u.search.includes("no-sw"))e.respondWith(new Response("<h1>shell</h1>",{headers:{"content-type":"text/html","x-frame-options":"DENY"}}))});`;
const page = (body) => `<!doctype html><html lang="zh"><head><style>body{margin:0;background:#000;color:#e7e9ea;font-family:sans-serif}#bar{position:sticky;top:0;z-index:3;will-change:transform;height:53px}#blur{backdrop-filter:blur(12px)}[data-testid=primaryColumn]{width:600px;border-left:1px solid rgb(47,51,54)}main{display:flex;flex:1}#app{display:flex}header{flex:1;display:flex;justify-content:flex-end;position:relative;z-index:3}header>div{width:275px}header>div>div{position:fixed;width:275px;height:100vh}nav a{display:block;color:inherit}nav a>div{display:flex;padding:12px}</style>
<script>window.__onAtHead=document.documentElement.hasAttribute('data-xm-on');</script></head><body>${body}</body></html>`;
const rail = `<header role="banner"><div><div><div><h1 style="margin:0;width:52px;height:52px"><a href="/home" aria-label="X">X</a></h1><nav>${NAV.map(([h, id, t]) => `<a href="${h}" data-testid="AppTabBar_${id}_Link"><div><div>●</div><div dir="ltr"><span>${t}</span></div></div></a>`).join("")}</nav><a href="/compose/post" data-testid="SideNav_NewTweet_Button">+</a></div></div></div></header>`;
const tabs = ["为你推荐", "正在关注", "科技", "优质蓝V原创博主"];
const home = page(`<div id="app">${rail}<main><div><div><div data-testid="primaryColumn"><div>
<div id="bar"><div id="blur"><div><div><nav role="navigation"><div style="display:flex"><div data-testid="ScrollSnap-SwipeableList"><div role="tablist" data-testid="ScrollSnap-List" style="display:flex">${tabs.map((t, i) => `<div role="presentation"><a role="tab" aria-selected="${!i}" href="#"><div><div dir="ltr">${t}</div></div></a></div>`).join("")}</div></div></div></nav></div></div></div></div>
<div></div><div id="composer"><div data-testid="tweetTextarea_0">有什么新鲜事</div></div><div style="height:1px"></div>
<div id="tl"><section role="region"><div><div id="root" style="position:relative"></div></div></section></div>
</div></div></div></div><div data-testid="sidebarColumn">right</div></main></div>
<div data-testid="GrokDrawer" onclick="window.__grokClicks=(window.__grokClicks||0)+1" style="position:fixed;right:20px;bottom:87px"><button style="width:55px;height:55px;border-radius:16px;background:rgba(0,0,0,.65);border:1px solid rgb(75,78,82);box-sizing:border-box">G</button></div>
<div data-testid="chat-drawer-root" style="position:fixed;right:20px;bottom:20px"><button style="width:55px;height:55px;border-radius:16px;background:rgba(0,0,0,.65);border:1px solid rgb(75,78,82);box-sizing:border-box">C</button></div>
<script>
class Rect{constructor(t,h){this._t=t;this._h=h}getTop(){return this._t}getBottom(){return this._t+this._h}getHeight(){return this._h}translateBy(d){return new Rect(this._t+d,this._h)}}
const vp={getRect(){return new Rect(0,innerHeight)},scrollTo(x,y){window.scrollTo(x,y)},scrollToTop(){this.scrollTo(0,0)},scrollBy(){},scrollY(){return window.scrollY}};
class List{constructor(){window.scroller=this;this._viewport=vp;this._rootRef={current:document.getElementById('root')};this._cells=new Map();this.props={cacheKey:'home',list:[{id:'impressionPlaceholder-home-conversation-1001'},{id:'tweet-1000'},{id:'tweet-1001'},...Array.from({length:60},(_,i)=>({id:'tweet-'+i}))],minimumOffscreenToViewportRatio:.5,preferredOffscreenToViewportRatio:2.5};this._h=i=>i.id.startsWith('impressionPlaceholder')?0:i.id==='newEntriesItem'?(window.__barH||0):i.id.includes('-gap-')?36:i.id.startsWith('feedback')?60:120+(+i.id.slice(6)*37)%160}
_getHeight(i){return this._h(i)}
_scheduleCriticalUpdate(){requestAnimationFrame(()=>this.u())}
u(){const r=this._viewport.getRect().translateBy(-this._rootRef.current.getBoundingClientRect().top);const lo=r.getTop(),hi=r.getBottom();let y=0;const keep=new Set();const caret='<span style="float:right;display:inline-flex;align-items:center"><button type="button" data-testid="caret" aria-haspopup="menu" aria-label="More" style="border:0;padding:0;background:none;display:inline-flex"><svg width="16" height="16"></svg></button></span>';for(const it of this.props.list){const h=this._h(it);if(y+h>=lo&&y<=hi){keep.add(it.id);if(!this._cells.has(it.id)){const c=document.createElement('div');c.dataset.testid='cellInnerDiv';c.style.cssText='position:absolute;width:100%;transform:translateY('+y+'px)';c.innerHTML=it.id==='newEntriesItem'?'<div id="mock-bar" role="button" tabindex="0" style="overflow:hidden;height:'+h+'px">show posts</div>':it.id.includes('-gap-')?'<a href="/i/status/'+it.id.split('-gap-')[1]+'" role="link" style="display:block;height:36px">show more replies</a>':'<article data-testid="tweet" style="overflow:hidden;height:'+h+'px">'+caret+'<a class="user" href="/someone">@someone</a> <a href="/x/status/'+it.id.slice(6)+'" role="link"><time>1h</time></a><p data-testid="tweetText">post '+it.id+'</p><button data-testid="like">like</button>'+(+it.id.slice(6)%5===0?'<div role="link" tabindex="0" data-testid="quote"><div><time>2h</time></div><div data-testid="tweetPhoto" style="height:8px;background:#333"></div>quoted</div>':'')+'</article>';const q=c.querySelector('[data-testid="quote"]');if(q){q.__reactFiber$mock={memoizedProps:{},return:{memoizedProps:{link:{pathname:"https://twitter.com/quoted/status/"+(70000+ +it.id.slice(6)),anchorless:true}},return:null}};q.addEventListener("click",()=>{window.__quoteLeft=(window.__quoteLeft||0)+1})}this._rootRef.current.append(c);this._cells.set(it.id,{getElement:()=>c})}}y+=h}for(const[id,c]of this._cells)if(!keep.has(id)){c.getElement().remove();this._cells.delete(id)}this._rootRef.current.style.minHeight=y+'px'}}
if (!location.search.includes("no-list")) addEventListener("DOMContentLoaded", () => {
  window.__listDelay = setTimeout(() => { const l = new List(); l.u(); },
    window.__xmListDelay ?? Number(new URLSearchParams(location.search).get("list-delay") ?? 20));
});
addEventListener('scroll',()=>window.scroller&&window.scroller._scheduleCriticalUpdate());
window.__xPops=0;addEventListener('popstate',()=>window.__xPops++);
</script>`);
const inner = (name) => page(`<div id="app">${rail}<main><div><div><div data-testid="primaryColumn"><div id="content" style="height:3000px">${name}</div></div></div></div><div data-testid="sidebarColumn">right</div></main></div><div id="layers" style="position:fixed;inset:0;z-index:1;pointer-events:none"></div><script>window.__topOk=(()=>{try{return window.top!==window}catch{return true}})();window.__loadId=Math.random();
const content=document.getElementById("content");content.prepend(document.createElement("div"));const root=document.createElement("div");content.append(root);
const layers=document.getElementById("layers");
const S={_rootRef:{current:root},_cells:new Map(),_getHeight(){return 100},_getHeightForItemId(){return 100},_getRenderCandidates(){return {}},_scheduleCriticalUpdate(){},props:{list:[]}};window.scroller=S;
const cellFor=(item,html)=>{const c=document.createElement("div");c.dataset.testid="cellInnerDiv";c.innerHTML=html;S._cells.set(item,{getElement:()=>c});return c};
const mediaRe=/^\\/(?:[^/]+\\/status\\/\\d+\\/(?:photo|video)\\/\\d+|[^/]+\\/(?:photo|header_photo))(?=\\/|$)/;
let renderedId=null;
const go=(href)=>{history.pushState(null,"",href);render()};
const caret='<span style="float:right;display:inline-flex;align-items:center"><button type="button" data-testid="caret" aria-haspopup="menu" aria-label="More" style="border:0;padding:0;background:none;display:inline-flex"><svg width="16" height="16"></svg></button></span>';
const render=()=>{if(mediaRe.test(location.pathname)){layers.style.pointerEvents="auto";layers.innerHTML='<div role="dialog" style="position:fixed;inset:0;background:#000"><div id="media-stage" style="height:200px">photo '+location.pathname+'</div><article data-testid="tweet" id="media-reply">'+caret+'<a href="/x/status/5900" role="link"><time>1h</time></a><p data-testid="tweetText">media reply 5900</p></article></div>';layers.querySelector("#media-reply").addEventListener("click",(e)=>{e.preventDefault();go("/x/status/5900")});return}
layers.innerHTML="";layers.style.pointerEvents="none";
const m=/status\\/(\\d+)/.exec(location.pathname);
if(m&&renderedId===+m[1]&&root.children.length>0)return;
root.innerHTML="";S._cells.clear();S.props={list:[]};
if(!m){renderedId=null;if(location.pathname!=="/someone"){const a=document.createElement("article");a.dataset.testid="tweet";a.innerHTML=caret+'<a href="/z/status/5003" role="link"><time>1h</time></a><p data-testid="tweetText">in the panel</p>';content.append(a)}return}
const id=+m[1];renderedId=id;const inThread=id>=5000&&id<6000;
const isArticle=id===5600;
const focal=cellFor("tweet-"+id,'<article data-testid="tweet" style="position:relative;z-index:0;height:'+(window.__focalHeight||300)+'px">'+caret+'post '+id+'<a class="focal-photo" href="/x/status/'+id+'/photo/1" style="display:inline-block"><div data-testid="tweetPhoto" style="width:40px;height:20px;background:#333"></div></a><a class="quoted-photo" href="/other/status/8888/photo/1" style="display:inline-block"><div data-testid="tweetPhoto" style="width:40px;height:20px;background:#555"></div></a>'+(isArticle?'<div id="head" style="position:relative;z-index:2;height:60px">header</div><div style="position:relative;z-index:0"><div role="group" id="compact" style="max-width:300px"><button data-testid="reply">reply</button></div></div>':'')+'<div style="position:relative;z-index:0"><div role="group" id="postbar"'+(isArticle?' style="max-width:none"':'')+'><button data-testid="reply">reply</button><button aria-haspopup="menu">share</button></div></div><div><div><button aria-haspopup="menu" id="sort">相关</button></div></div></article><div><div data-testid="tweetTextarea_0">box</div></div>');
for(const a of focal.querySelectorAll(".focal-photo, .quoted-photo"))a.addEventListener("click",(e)=>{e.preventDefault();go(a.getAttribute("href"))});
root.append(focal);
const replies=inThread?[5900,5901,5902]:[];
const replyCells=replies.map((n)=>{const c=cellFor("conversationthread-"+n+"-tweet-"+n,'<article data-testid="tweet" style="height:120px">'+caret+'<a href="/x/status/'+n+'" role="link"><time>1h</time></a><p data-testid="tweetText">'+(n===5901?"reply with mutedword":"reply "+n)+'</p></article>');c.querySelector("article").addEventListener("click",()=>go("/x/status/"+n));root.append(c);return c});
const after=["tweet-"+id,...replies.map((n)=>"conversationthread-"+n+"-tweet-"+n)].map((i)=>({id:i}));
S.props={list:after};
const above=id===5500?[5400]:inThread&&id!==5001?[5001,5002,5003,5004].filter((n)=>n<id):id>=5900&&id<6000?[5001,5002,5003]:[];
if(!above.length)return;
const path=location.pathname;
setTimeout(()=>{if(location.pathname!==path)return;
above.map((n)=>{const c=cellFor("tweet-"+n,'<article data-testid="tweet" style="height:'+(n===5001?700:240)+'px">'+caret+'<a href="/x/status/'+n+'" role="link"><time>1h</time></a><p data-testid="tweetText">above '+n+' mutedword</p></article>');c.querySelector("article").addEventListener("click",()=>go("/x/status/"+n));return c}).reverse().forEach((c)=>root.prepend(c));
S.props={list:[...above.map((n)=>({id:"tweet-"+n})),...after]};
},window.__chainDelay===undefined?120:window.__chainDelay)};
render();addEventListener("popstate",render);
addEventListener("keydown",(e)=>{if(e.key==="Escape"&&layers.querySelector('[role="dialog"]'))history.back()});
</script>`);
const third = `<!doctype html><title>third</title><iframe id="f" src="https://x.com/notifications"></iframe><iframe id="g" src="https://x.com/robots.txt?xm-panel=%2Fnotifications"></iframe>`;

export { home, inner, third, SW };

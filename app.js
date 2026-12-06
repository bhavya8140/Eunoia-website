const API = "https://eunoia-backend-nz6a.onrender.com";
const state = { token: localStorage.getItem("eunoia_access"), refresh: localStorage.getItem("eunoia_refresh"), user: null, workspaces: [], channels: [], conversations: [], activeWorkspace: null, activeConversation: null, socket: null, messages: [], analysisEnabled: false };
const $ = (id) => document.getElementById(id);
const esc = (v="") => String(v).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function notice(message, error=false){const el=$("workspaceView").hidden ? $("authNotice") : $("appNotice");el.textContent=message;el.className="notice show"+(error?" error":"");}
function clearNotice(){$("authNotice").className="notice";$("appNotice").className="notice-area notice";}
function saveTokens(data){state.token=data.access_token;state.refresh=data.refresh_token;localStorage.setItem("eunoia_access",state.token);localStorage.setItem("eunoia_refresh",state.refresh);}
function clearSession(){state.token=state.refresh=null;state.user=null;localStorage.removeItem("eunoia_access");localStorage.removeItem("eunoia_refresh");if(state.socket)state.socket.close();state.socket=null;}
async function api(path, options={}) {
  const headers={"Content-Type":"application/json",...(options.headers||{})};
  if(state.token) headers.Authorization="Bearer "+state.token;
  let response=await fetch(API+path,{...options,headers});
  if(response.status===401 && state.refresh && !options.noRefresh){
    const refreshed=await fetch(API+"/auth/refresh",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({refresh_token:state.refresh})});
    if(refreshed.ok){saveTokens(await refreshed.json());headers.Authorization="Bearer "+state.token;response=await fetch(API+path,{...options,headers});}
    else clearSession();
  }
  const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{};}catch{data={detail:raw};}
  if(!response.ok) throw new Error(data.detail||data.message||("Request failed ("+response.status+")"));
  return data;
}
function showAuth(mode="login"){
  $("authView").hidden=false;$("workspaceView").hidden=true;
  $("authTitle").textContent=mode==="register"?"Create your Eunoia account":"Welcome back";$("authNotice").className="notice";
  $("authSubtitle").textContent=mode==="register"?"A shared account for your Eunoia web and mobile app.":"Sign in to continue to your workspace.";
  $("registerFields").hidden=mode!=="register";$("displayName").required=mode==="register";$("username").required=mode==="register";$("email").type=mode==="register"?"email":"text";$("email").autocomplete=mode==="register"?"email":"username";$("password").autocomplete=mode==="register"?"new-password":"current-password";
  $("authSubmit").textContent=mode==="register"?"Create account":"Sign in";
  $("authSwitch").innerHTML=mode==="register"?'Already have an account? <button type="button" class="link-button" id="switchAuth">Sign in</button>':'New to Eunoia? <button type="button" class="link-button" id="switchAuth">Create account</button>';
  $("switchAuth").onclick=()=>showAuth(mode==="register"?"login":"register");
  $("authForm").dataset.mode=mode;
}
async function loadWorkspace(){
  state.workspaces=await api("/workspaces");
  state.conversations=await api("/conversations");
  const list=$("workspaceList");
  list.innerHTML=state.workspaces.map(w=>'<button class="workspace-option '+(w.id===state.activeWorkspace?'selected':'')+'" data-id="'+esc(w.id)+'">'+esc(w.name)+'</button>').join("")||'<p class="muted small">No workspaces yet</p>';
  list.querySelectorAll("button").forEach(b=>b.onclick=()=>selectWorkspace(b.dataset.id));
  if(!state.activeWorkspace && state.workspaces.length) state.activeWorkspace=state.workspaces[0].id;
  if(state.activeWorkspace) await selectWorkspace(state.activeWorkspace,false);
  renderDirects();
}
async function selectWorkspace(id, reload=true){
  state.activeWorkspace=id;
  const w=state.workspaces.find(x=>x.id===id);$("currentWorkspace").textContent=w?.name||"Workspace";
  if(reload) await loadWorkspace();
  else {
    state.channels=await api("/workspaces/"+encodeURIComponent(id)+"/channels");
    renderChannels();
  }
}
function renderChannels(){
  const wrap=$("channelList");
  wrap.innerHTML=state.channels.map(c=>'<button class="nav-item '+(state.activeConversation===state.conversations.find(x=>x.channel_id===c.id)?.id?'active':'')+'" data-id="'+esc(c.id)+'"><span>#</span>'+esc(c.name)+'</button>').join("")||'<p class="muted small">No channels yet</p>';
  wrap.querySelectorAll("button").forEach(b=>b.onclick=()=>openChannel(b.dataset.id));
}
function renderDirects(){
  const directs=state.conversations.filter(c=>c.conversation_type==="direct");
  $("directList").innerHTML=directs.map(c=>'<button class="nav-item" data-id="'+esc(c.id)+'" data-title="'+esc(c.other_user?.display_name||c.other_user?.username||"Direct message")+'"><span>◦</span>'+esc(c.other_user?.display_name||c.other_user?.username||"Direct message")+'</button>').join("")||'<p class="muted small">No direct messages</p>';
  $("directList").querySelectorAll("button").forEach(b=>b.onclick=()=>openConversation(b.dataset.id,b.dataset.title||"Direct message"));
}
async function openChannel(channelId){
  const c=state.channels.find(x=>x.id===channelId);const conv=state.conversations.find(x=>x.channel_id===channelId);
  if(!conv){notice("This channel has no conversation attached yet.",true);return;}
  await openConversation(conv.id,"# "+(c?.name||conv.title||"channel"));
}
async function openConversation(id,title){
  if(state.socket){state.socket.close();state.socket=null;}
  state.activeConversation=id;$("conversationTitle").textContent=title;$("chatTitle").textContent=title;$("conversationSubtitle").textContent="Messages are shared with conversation members";
  $("emptyState").hidden=true;$("chatPanel").hidden=false;$("messageList").innerHTML='<p class="muted">Loading conversation…</p>';
  try{
    state.messages=await api("/conversations/"+encodeURIComponent(id)+"/messages?limit=100");
    renderMessages();
    const wsUrl=API.replace(/^http/,"ws")+"/ws/conversations/"+encodeURIComponent(id)+"?token="+encodeURIComponent(state.token);
    state.socket=new WebSocket(wsUrl);
    state.socket.onmessage=e=>{const m=JSON.parse(e.data);if(m.type==="analysis_ready")return;if(m.id&&!state.messages.some(x=>x.id===m.id)){state.messages.push(m);renderMessages();}};
    state.socket.onclose=()=>{};
  }catch(e){notice(e.message,true);}
}
function renderMessages(){
  const list=$("messageList");
  list.innerHTML=state.messages.map(m=>'<article class="chat-message '+(m.sender_id===state.user?.id?'mine':'')+'"><div class="message-author">'+(m.sender_id===state.user?.id?'You':'Member')+' <time>'+new Date(m.created_at).toLocaleString()+'</time></div><p>'+esc(m.content)+'</p></article>').join("")||'<p class="muted">No messages yet. Start the conversation.</p>';
  list.scrollTop=list.scrollHeight;
}
async function boot(){
  try{
    state.user=await api("/auth/me");
    $("userName").textContent=state.user.display_name||state.user.username;
    $("userEmail").textContent=state.user.email;
    $("authView").hidden=true;$("workspaceView").hidden=false;clearNotice();
    const pref=await api("/privacy/preferences");state.analysisEnabled=!!pref.analysis_enabled;$("analysisToggle").checked=state.analysisEnabled;
    await loadWorkspace();
  }catch(e){clearSession();showAuth("login");}
}
$("authForm").addEventListener("submit",async e=>{
  e.preventDefault();clearNotice();const mode=e.currentTarget.dataset.mode;
  const email=$("email").value.trim(),password=$("password").value;
  try{
    if(mode==="register"){
      await api("/auth/register",{method:"POST",noRefresh:true,body:JSON.stringify({email,username:$("username").value.trim(),display_name:$("displayName").value.trim(),password})});
      showAuth("login");$("email").value=email;$("password").value="";notice("Account created. Sign in with your new credentials.");
    }else{
      const data=await api("/auth/login",{method:"POST",noRefresh:true,body:JSON.stringify({username_or_email:email,password})});
      saveTokens(data);await boot();
    }
  }catch(err){notice(err.message,true);}
});
$("signOut").onclick=async()=>{try{if(state.refresh)await api("/auth/logout",{method:"POST",body:JSON.stringify({refresh_token:state.refresh})});}catch{}clearSession();showAuth("login");};
$("newWorkspace").onclick=async()=>{const name=prompt("Workspace name");if(!name)return;try{const w=await api("/workspaces",{method:"POST",body:JSON.stringify({name})});state.activeWorkspace=w.id;await loadWorkspace();notice("Workspace created.");}catch(e){notice(e.message,true);}};
$("newChannel").onclick=async()=>{if(!state.activeWorkspace){notice("Create or select a workspace first.",true);return;}const name=prompt("Channel name (letters, numbers, _ or -)");if(!name)return;try{await api("/workspaces/"+encodeURIComponent(state.activeWorkspace)+"/channels",{method:"POST",body:JSON.stringify({name})});await loadWorkspace();notice("Channel created.");}catch(e){notice(e.message,true);}};
$("newDirect").onclick=async()=>{const username=prompt("Enter the Eunoia username");if(!username)return;try{const c=await api("/conversations/direct",{method:"POST",body:JSON.stringify({username})});state.conversations=await api("/conversations");renderDirects();await openConversation(c.id,"Direct message · "+username);}catch(e){notice(e.message,true);}};
$("messageForm").addEventListener("submit",async e=>{e.preventDefault();const input=$("messageInput"),content=input.value.trim();if(!content||!state.activeConversation)return;try{if(state.socket?.readyState===WebSocket.OPEN)state.socket.send(content);else await api("/conversations/"+encodeURIComponent(state.activeConversation)+"/messages",{method:"POST",body:JSON.stringify({content})});input.value="";}catch(err){notice(err.message,true);}});
$("analysisToggle").addEventListener("change",async e=>{try{const pref=await api("/privacy/preferences");await api("/privacy/preferences",{method:"PUT",body:JSON.stringify({analysis_enabled:e.target.checked,retention_days:pref.retention_days||30})});state.analysisEnabled=e.target.checked;notice(e.target.checked?"Private AI assistance enabled.":"Private AI assistance disabled.");}catch(err){e.target.checked=!e.target.checked;notice(err.message,true);}});
$("rewriteButton").onclick=async()=>{if(!state.analysisEnabled){notice("Enable private AI assistance in your privacy settings first.",true);return;}const text=$("messageInput").value.trim();if(!text){notice("Write a draft first.",true);return;}try{const r=await api("/intelligence/rewrite",{method:"POST",body:JSON.stringify({text,tone:"calm"})});$("messageInput").value=r.rewritten_text;}catch(e){notice(e.message,true);}};
$("refreshButton").onclick=()=>loadWorkspace().catch(e=>notice(e.message,true));
$("homeLink").onclick=()=>{if(state.socket)state.socket.close();state.activeConversation=null;$("chatPanel").hidden=true;$("emptyState").hidden=false;};
showAuth("login");
if(state.token)boot();

const GOOGLE_WEB_CLIENT_ID = "936590015203-1b8v7pu1m8idm8k7acmcik2nb0r4d13u.apps.googleusercontent.com";
async function handleGoogleCredential(response) {
  try {
    const data = await api("/auth/google", {method:"POST", noRefresh:true, body:JSON.stringify({id_token:response.credential})});
    saveTokens(data);
    await boot();
  } catch (err) {
    notice(err.message, true);
  }
}
function initGoogleSignIn() {
  if (!window.google?.accounts?.id || !$("googleButton")) return;
  window.google.accounts.id.initialize({client_id:GOOGLE_WEB_CLIENT_ID, callback:handleGoogleCredential, auto_select:false});
  window.google.accounts.id.renderButton($("googleButton"), {theme:"filled_black", size:"large", shape:"pill", text:"continue_with", width:360});
}
window.addEventListener("load", initGoogleSignIn);

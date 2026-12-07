const API = "https://eunoia-backend-nz6a.onrender.com";
const state = { token: localStorage.getItem("eunoia_access"), refresh: localStorage.getItem("eunoia_refresh"), user: null, workspaces: [], channels: [], conversations: [], activeWorkspace: null, activeConversation: null, activeChannelId: null, socket: null, messages: [], analysisEnabled: false, memberNames: {}, memberDisplayNames: {}, rewriteSource: null, rewriteLastOutput: null, insightsBackfillRequested: {} };
const $ = (id) => document.getElementById(id);
const esc = (v="") => String(v).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function notice(message, error=false){const el=$("workspaceView").hidden ? $("authNotice") : $("appNotice");el.textContent=message;el.className="notice show"+(error?" error":"");}
function clearNotice(){$("authNotice").className="notice";$("appNotice").className="notice-area notice";}
function saveTokens(data){state.token=data.access_token;state.refresh=data.refresh_token;localStorage.setItem("eunoia_access",state.token);localStorage.setItem("eunoia_refresh",state.refresh);}
function clearSession(){state.token=state.refresh=null;state.user=null;localStorage.removeItem("eunoia_access");localStorage.removeItem("eunoia_refresh");if(state.socket)state.socket.close();state.socket=null;}
let refreshInFlight=null;
async function refreshSession(){
  if(!refreshInFlight){
    refreshInFlight=(async()=>{
      if(!state.refresh) throw new Error("No refresh session is available. Please sign in again.");
      const response=await fetch(API+"/auth/refresh",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({refresh_token:state.refresh})});
      const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{};}catch{data={detail:raw};}
      if(!response.ok){
        if(response.status===401||response.status===403) clearSession();
        const error=new Error(data.detail||data.message||("Session refresh failed ("+response.status+")"));
        error.status=response.status;
        throw error;
      }
      saveTokens(data);
      return state.token;
    })().finally(()=>{refreshInFlight=null;});
  }
  return refreshInFlight;
}
async function api(path, options={}) {
  const headers={"Content-Type":"application/json",...(options.headers||{})};
  if(state.token) headers.Authorization="Bearer "+state.token;
  let response=await fetch(API+path,{...options,headers});
  if(response.status===401 && state.refresh && !options.noRefresh){
    await refreshSession();
    headers.Authorization="Bearer "+state.token;
    response=await fetch(API+path,{...options,headers});
  }
  const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{};}catch{data={detail:raw};}
  if(!response.ok){
    const error=new Error(data.detail||data.message||("Request failed ("+response.status+")"));
    error.status=response.status;
    throw error;
  }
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
  $("directList").querySelectorAll("button").forEach(b=>b.onclick=()=>{state.activeChannelId=null;openConversation(b.dataset.id,b.dataset.title||"Direct message");});
}
async function openChannel(channelId){
  state.activeChannelId=channelId;
  const c=state.channels.find(x=>x.id===channelId);const conv=state.conversations.find(x=>x.channel_id===channelId);
  if(!conv){notice("This channel has no conversation attached yet.",true);return;}
  await openConversation(conv.id,"# "+(c?.name||conv.title||"channel"));
}
async function loadConversationMembers(conversationId){
  state.memberNames={};state.memberDisplayNames={};
  const conversation=state.conversations.find(x=>x.id===conversationId);
  if(!conversation)return;
  if(conversation.other_user){
    state.memberNames[conversation.other_user.id]=conversation.other_user.username;
    state.memberDisplayNames[conversation.other_user.id]=conversation.other_user.display_name;
  }
  if(conversation.channel_id){
    const channel=state.channels.find(x=>x.id===conversation.channel_id);
    const workspaceId=conversation.workspace_id||channel?.workspace_id;
    if(!workspaceId)return;
    try{
      const members=await api("/workspaces/"+encodeURIComponent(workspaceId)+"/channels/"+encodeURIComponent(conversation.channel_id)+"/members");
      members.forEach(member=>{
        state.memberNames[member.id]=member.username;
        state.memberDisplayNames[member.id]=member.display_name;
      });
    }catch(e){/* Message payload usernames remain the primary source. */}
  }
}
async function openConversation(id,title){
  const selectedConversation=state.conversations.find(x=>x.id===id);
  if(selectedConversation?.channel_id){
    state.activeChannelId=selectedConversation.channel_id;
    state.activeWorkspace=selectedConversation.workspace_id||state.channels.find(x=>x.id===selectedConversation.channel_id)?.workspace_id||state.activeWorkspace;
  }
  $("manageChannel").hidden=!state.activeChannelId;
  $("deleteChannel").hidden=!state.activeChannelId;
  if(state.socket){state.socket.close();state.socket=null;}
  state.activeConversation=id;$("conversationTitle").textContent=title;$("chatTitle").textContent=title;$("conversationSubtitle").textContent="Messages are shared with conversation members";
  $("emptyState").hidden=true;$("chatPanel").hidden=false;$("messageList").innerHTML='<p class="muted">Loading conversation…</p>';
  try{
    await loadConversationMembers(id);
    state.messages=await api("/conversations/"+encodeURIComponent(id)+"/messages?limit=100");
    renderMessages();
    const wsUrl=API.replace(/^http/,"ws")+"/ws/conversations/"+encodeURIComponent(id)+"?token="+encodeURIComponent(state.token);
    state.socket=new WebSocket(wsUrl);
    state.socket.onmessage=e=>{
      const m=JSON.parse(e.data);
      if(m.type==="analysis_ready"){
        if(m.reason==="privacy_preference_changed"&&state.activeConversation){
          state.insightsBackfillRequested[state.activeConversation]=false;
        }
        if(m.visibility==="shared"||m.user_id===state.user?.id)loadInsights();
        return;
      }
      if(m.id&&!state.messages.some(x=>x.id===m.id)){state.messages.push(m);renderMessages();}
    };
    state.socket.onclose=()=>{};
    await loadInsights();
  }catch(e){notice(e.message,true);}
}
function renderMessages(){
  const list=$("messageList");
  list.innerHTML=state.messages.map(m=>{
    const mine=m.sender_id===state.user?.id;
    const username=m.sender_username||m.username||state.memberNames[m.sender_id];
    const displayName=m.sender_display_name||m.display_name||state.memberDisplayNames[m.sender_id];
    const author=mine?"You":(username?"@"+username:(displayName||"Unknown user"));
    return '<article class="chat-message '+(mine?'mine':'')+'"><div class="message-author">'+esc(author)+' <time>'+new Date(m.created_at).toLocaleString()+'</time></div><p>'+esc(m.content)+'</p></article>';
  }).join("")||'<p class="muted">No messages yet. Start the conversation.</p>';
  list.scrollTop=list.scrollHeight;
}
function renderInsights(latest, sharingStatus="shared"){
  const panel=$("insightsPanel");
  if(!state.analysisEnabled){panel.hidden=true;return;}
  panel.hidden=false;
  if(sharingStatus==="awaiting_member_consent"){
    panel.innerHTML='<div class="insights-heading"><div><span class="insights-kicker">SHARED CONVERSATION INSIGHTS</span><strong>Waiting for member consent</strong></div></div><p class="insights-muted">Every member of this conversation must enable AI assistance before shared analysis can run. Each person controls their own setting. No shared analysis is created until everyone has opted in.</p>';
    return;
  }
  if(!latest){
    panel.innerHTML='<div class="insights-heading"><div><span class="insights-kicker">SHARED CONVERSATION INSIGHTS</span><strong>Conversation insights</strong></div></div><p class="insights-muted">No shared analysis is available yet. Send a new message after all members have enabled AI assistance.</p>';
    return;
  }
  const analysis=latest.analysis||{};
  const context=analysis.conversation_context||{};
  const level=esc(latest.tension_level||analysis.tension_level||"unknown");
  const score=Number(latest.tension_score??analysis.tension_score??0);
  const trend=esc(context.trend||"insufficient history").replaceAll("_"," ");
  const signals=Array.isArray(context.contextual_signals)?context.contextual_signals.map(x=>esc(x.replaceAll("_"," "))).join(" · "):"";
  panel.innerHTML='<div class="insights-heading"><div><span class="insights-kicker">SHARED WITH ALL OPTED-IN MEMBERS</span><strong>Conversation insights</strong></div><div class="insights-score"><b>'+esc(score)+'/100</b><span>'+level+' tension</span></div></div>'+
    '<div class="insights-meta"><span>Trend: '+trend+'</span><span>Context adjustment: '+esc(analysis.contextual_adjustment??context.contextual_adjustment??0)+'</span></div>'+
    (signals?'<div class="insights-meta"><span>Context signals: '+signals+'</span></div>':'')+
    '<p class="insights-explanation">'+esc(context.explanation||"Analysis is based on the current message and recent conversation context.")+'</p>'+
    (context.possible_escalation?'<p class="insights-warning">Possible escalation detected. Consider pausing before replying.</p>':'')+
    '<button type="button" class="insights-refresh" id="refreshInsights">Refresh insights</button>';
  $("refreshInsights").onclick=()=>loadInsights();
}
async function loadInsights(){
  const panel=$("insightsPanel");
  const conversationId=state.activeConversation;
  if(!state.analysisEnabled||!conversationId){panel.hidden=true;return;}
  panel.hidden=false;
  panel.innerHTML='<div class="insights-heading"><div><span class="insights-kicker">SHARED CONVERSATION INSIGHTS</span><strong>Conversation insights</strong></div></div><p class="insights-muted">Checking recent conversation…</p>';
  try{
    const data=await api("/intelligence/conversations/"+encodeURIComponent(conversationId)+"/history?limit=10");
    if(state.activeConversation!==conversationId)return;
    if(data.sharing_status==="awaiting_member_consent"){
      renderInsights(null,"awaiting_member_consent");
      return;
    }
    let records=data.records||[];
    // Backfill once after consent becomes shared, even when older insight
    // rows exist. This catches messages sent while another member had AI off.
    if(data.sharing_status==="shared"&&!state.insightsBackfillRequested[conversationId]){
      const backfill=await api("/intelligence/conversations/"+encodeURIComponent(conversationId)+"/analyze-recent",{method:"POST"});
      if(state.activeConversation!==conversationId)return;
      // Only mark the backfill complete when it actually analyzed messages,
      // or when there are no messages to analyze. Failed/empty attempts can retry.
      state.insightsBackfillRequested[conversationId]=
        Number(backfill.analyzed_count||0)>0 || Number(backfill.records_available||0)===0;
      if(backfill.sharing_status==="awaiting_member_consent"){
        renderInsights(null,"awaiting_member_consent");
        return;
      }
      const refreshed=await api("/intelligence/conversations/"+encodeURIComponent(conversationId)+"/history?limit=10");
      if(refreshed.sharing_status==="awaiting_member_consent"){
        state.insightsBackfillRequested[conversationId]=false;
        renderInsights(null,"awaiting_member_consent");
        return;
      }
      records=refreshed.records||[];
      if(!records.length){
        renderInsights(null,refreshed.sharing_status||"shared");
        if(Number(backfill.records_available||0)>0) state.insightsBackfillRequested[conversationId]=false;
        return;
      }
      renderInsights(records[0],refreshed.sharing_status||"shared");
      return;
    }
    if(!records.length){renderInsights(null,data.sharing_status||"shared");return;}
    renderInsights(records[0],data.sharing_status||"shared");
  }catch(e){
    if(state.activeConversation!==conversationId)return;
    state.insightsBackfillRequested[conversationId]=false;
    panel.innerHTML='<div class="insights-heading"><div><span class="insights-kicker">SHARED CONVERSATION INSIGHTS</span><strong>Conversation insights</strong></div></div><p class="insights-muted">'+esc(e.message||"Insights could not be loaded.")+'</p><button type="button" class="insights-refresh" id="retryInsights">Try again</button>';
    $("retryInsights").onclick=()=>loadInsights();
  }
}
async function boot(){
  try{
    state.user=await api("/auth/me");
    $("userName").textContent=state.user.display_name||state.user.username;
    $("userEmail").textContent=state.user.email;
    $("authView").hidden=true;$("workspaceView").hidden=false;clearNotice();
    const pref=await api("/privacy/preferences");state.analysisEnabled=!!pref.analysis_enabled;$("analysisToggle").checked=state.analysisEnabled;
    await loadWorkspace();
  }catch(e){
    if(e.status===401||!state.token){
      clearSession();showAuth("login");
    }else{
      notice("Connection could not be refreshed. Your saved session is still available; check the connection and try Refresh again.",true);
    }
  }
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
async function startDirectMessage(){
  const username=prompt("Enter the Eunoia username of the person you want to message");
  if(!username?.trim())return;
  try{
    const matches=await api("/auth/users/search?q="+encodeURIComponent(username.trim()));
    let chosen=matches.find(u=>u.username.toLowerCase()===username.trim().toLowerCase());
    if(!chosen&&matches.length){
      const options=matches.map(u=>"@"+u.username+" — "+(u.display_name||u.username)).join("\\n");
      const pick=prompt("Matching Eunoia accounts:\\n"+options+"\\n\\nEnter the exact username to message");
      if(pick)chosen=matches.find(u=>u.username.toLowerCase()===pick.trim().replace(/^@/,"").toLowerCase());
    }
    if(!chosen){notice("No exact Eunoia username selected. No conversation was created.",true);return;}
    const conversation=await api("/conversations/direct",{method:"POST",body:JSON.stringify({username:chosen.username})});
    state.conversations=await api("/conversations");renderDirects();
    state.activeChannelId=null;
    await openConversation(conversation.id,"Direct message · "+(chosen.display_name||chosen.username));
  }catch(e){notice(e.message,true);}
}
$("newDirect").onclick=startDirectMessage;
$("newDmInline").onclick=startDirectMessage;
$("emptyNewDm").onclick=startDirectMessage;
$("messageForm").addEventListener("submit",async e=>{e.preventDefault();const input=$("messageInput"),content=input.value.trim();if(!content||!state.activeConversation)return;try{if(state.socket?.readyState===WebSocket.OPEN)state.socket.send(content);else await api("/conversations/"+encodeURIComponent(state.activeConversation)+"/messages",{method:"POST",body:JSON.stringify({content})});input.value="";state.rewriteSource=null;state.rewriteLastOutput=null;}catch(err){notice(err.message,true);}});
$("analysisToggle").addEventListener("change",async e=>{try{const pref=await api("/privacy/preferences");await api("/privacy/preferences",{method:"PUT",body:JSON.stringify({analysis_enabled:e.target.checked,retention_days:pref.retention_days||30})});state.analysisEnabled=e.target.checked;if(state.analysisEnabled)loadInsights();else $("insightsPanel").hidden=true;notice(e.target.checked?"AI assistance enabled.":"AI assistance disabled.");}catch(err){e.target.checked=!e.target.checked;notice(err.message,true);}});
$("rewriteButton").onclick=async()=>{
  if(!state.analysisEnabled){notice("To use Rewrite, first enable AI assistance in the left sidebar. This is an explicit opt-in.",true);return;}
  const currentText=$("messageInput").value.trim();
  if(!currentText){notice("Write a draft first, then choose Rewrite.",true);return;}
  const text=(state.rewriteLastOutput&&currentText===state.rewriteLastOutput)?(state.rewriteSource||currentText):currentText;
  if(!state.rewriteLastOutput||currentText!==state.rewriteLastOutput)state.rewriteSource=currentText;
  const button=$("rewriteButton");button.disabled=true;button.textContent="Rewriting…";
  try{
    const r=await api("/intelligence/rewrite",{method:"POST",body:JSON.stringify({text,tone:$("rewriteTone").value})});
    state.rewriteLastOutput=r.rewritten_text;
    $("messageInput").value=r.rewritten_text;notice("Draft rewritten from your original text. Review it before sending.");
  }catch(e){
    notice(e.message.includes("configuration")||e.message.includes("unavailable")
      ? "Rewrite service is not configured on the backend yet. The backend needs its GROQ_API_KEY environment variable."
      : e.message,true);
  }finally{button.disabled=false;button.textContent="Rewrite";}
};
$("manageChannel").onclick=async()=>{
  const channel=state.channels.find(x=>x.id===state.activeChannelId);
  const conversation=state.conversations.find(x=>x.id===state.activeConversation);
  const workspaceId=channel?.workspace_id||conversation?.workspace_id||state.activeWorkspace;
  if(!channel||!workspaceId){notice("Open a channel before managing its people.",true);return;}
  const base="/workspaces/"+encodeURIComponent(workspaceId)+"/channels/"+encodeURIComponent(channel.id)+"/members";
  try{
    const members=await api(base);
    const summary=members.map(m=>(m.display_name||m.username)+" (@"+m.username+")").join("\n")||"No members";
    const action=prompt("PEOPLE IN #"+channel.name+"\n\n"+summary+"\n\nType ADD to add someone, REMOVE to remove someone, or Cancel.");
    if(!action)return;
    if(action.trim().toLowerCase()==="add"){
      const identifier=prompt("Enter their Eunoia username or registered account email.");
      if(!identifier?.trim())return;
      let email=identifier.trim().toLowerCase();
      if(!email.includes("@")){
        const matches=await api("/auth/users/search?q="+encodeURIComponent(identifier.trim()));
        const selected=matches.find(u=>u.username?.toLowerCase()===identifier.trim().replace(/^@/,"").toLowerCase());
        if(!selected?.email){notice("No exact Eunoia username found. Check the username and try again.",true);return;}
        email=selected.email.trim().toLowerCase();
      }
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){
        notice("Enter a valid Eunoia username or registered account email.",true);return;
      }
      await api(base,{method:"POST",body:JSON.stringify({email})});
      const updated=await api(base);
      notice("Person added to #"+channel.name+". Current members: "+updated.map(m=>"@"+m.username).join(", "));
      return;
    }
    if(action.trim().toLowerCase()==="remove"){
      const username=prompt("Enter the exact username to remove (without or with @).");if(!username)return;
      const target=username.trim().replace(/^@/,"").toLowerCase();
      const member=members.find(m=>m.username.toLowerCase()===target);
      if(!member){notice("That username is not in this channel.",true);return;}
      if(!confirm("Remove @"+member.username+" from #"+channel.name+"?"))return;
      await api(base+"/"+encodeURIComponent(member.id),{method:"DELETE"});
      const updated=await api(base);
      notice("Person removed. Remaining members: "+(updated.map(m=>"@"+m.username).join(", ")||"none"));
      return;
    }
    notice("No changes made.");
  }catch(e){notice(e.message,true);}
};
$("deleteChannel").onclick=async()=>{
  const channel=state.channels.find(x=>x.id===state.activeChannelId);if(!channel||!state.activeWorkspace)return;
  if(!confirm("Permanently delete #"+channel.name+" and its messages? This cannot be undone."))return;
  try{
    await api("/workspaces/"+encodeURIComponent(state.activeWorkspace)+"/channels/"+encodeURIComponent(channel.id),{method:"DELETE"});
    state.activeChannelId=null;state.activeConversation=null;
    $("chatPanel").hidden=true;$("emptyState").hidden=false;
    state.conversations=await api("/conversations");await selectWorkspace(state.activeWorkspace,false);
    $("conversationTitle").textContent="Channel deleted";notice("Channel deleted.");
  }catch(e){notice(e.message,true);}
};
$("refreshButton").onclick=()=>loadWorkspace().catch(e=>notice(e.message,true));
$("homeLink").onclick=()=>{if(state.socket)state.socket.close();state.activeConversation=null;state.activeChannelId=null;$("manageChannel").hidden=true;$("deleteChannel").hidden=true;$("chatPanel").hidden=true;$("emptyState").hidden=false;};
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
  window.google.accounts.id.initialize({client_id:GOOGLE_WEB_CLIENT_ID, callback:handleGoogleCredential, auto_select:false, cancel_on_tap_outside:true});
  window.google.accounts.id.renderButton($("googleButton"), {theme:"filled_black", size:"large", shape:"pill", text:"continue_with", width:360});
}
window.addEventListener("load", initGoogleSignIn);

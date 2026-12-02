(function () {
  const API = window.EcoSwapAPI;
  const role = API.role;
  const configs = {
    student: { title: "Student Portal", short: "Student", subtitle: "Turn recyclables into everyday rewards.", emoji: "🎓", menu: [["overview","⌂","Overview"],["turnin","♻","Turn in materials"],["redeem","🛍","Redeem items"],["activity","↗","Point activity"],["feedback","✉","Feedback"],["profile","⚙","My profile"]] },
    stall_owner: { title: "Stall Owner Portal", short: "Stall Owner", subtitle: "Manage your canteen rewards and student orders.", emoji: "🏪", menu: [["overview","⌂","Overview"],["redemptions","▤","Student redemptions"],["feedback","✉","Feedback"],["profile","⚙","My profile"]] },
    point_manager: { title: "Point Manager Portal", short: "Point Manager", subtitle: "Verify recyclables and keep the program moving.", emoji: "🧾", menu: [["overview","⌂","Overview"],["verification","♻","Verify materials"],["stalls","🏪","Stall approvals"],["reports","▥","Reports"],["feedback","✉","Feedback"],["profile","⚙","My profile"]] },
    point_leader: { title: "Point Leader Portal", short: "Point Leader", subtitle: "Manage point rules, managers, and program-wide reporting.", emoji: "🌱", menu: [["overview","⌂","Overview"],["items","⚖","Point settings"],["managers","♙","Point Managers"],["accounts","⊖","Account Management"],["reports","▥","Reports"],["feedback","✉","Feedback"]] },
  };
  const cfg = configs[role] || configs.student;
  let currentUser = null;
  let currentPage = "overview";
  let cache = {};

  const appRoot = () => document.getElementById("app");
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
  const fmtDate = (value) => value ? new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short"}).format(new Date(value)) : "—";
  const points = (n) => `${Number(n || 0).toLocaleString()} pts`;
  const initials = (name) => (String(name || "E").trim().split(/\s+/).slice(0,2).map(x=>x[0]).join("").toUpperCase() || "E");
  const empty = (title, sub) => `<div class="empty-state"><div class="empty-icon">🌿</div><b>${esc(title)}</b><span>${esc(sub || "There is nothing to show here yet.")}</span></div>`;
  const statusPill = (value) => `<span class="status status-${esc(String(value || "pending").toLowerCase())}">${esc(value || "pending")}</span>`;
  const field = (label, name, type="text", placeholder="", required=true, extra="") => `<div class="form-field ${extra}"><label>${esc(label)}</label><input name="${esc(name)}" type="${type}" placeholder="${esc(placeholder)}" ${required?"required":""} autocomplete="${type==="password"?"new-password":"off"}"></div>`;
  const selectField = (label, name, options, extra="") => `<div class="form-field ${extra}"><label>${esc(label)}</label><select name="${esc(name)}" required>${options.map(o=>`<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("")}</select></div>`;
  function toast(message, isError=false) {
    document.querySelectorAll(".toast").forEach(n=>n.remove());
    const node=document.createElement("div");node.className=`toast${isError?" error":""}`;node.textContent=message;document.body.appendChild(node);
    setTimeout(()=>node.remove(),4200);
  }
  async function api(path, opts) { return API.request(path, opts); }
  function setLoading(button, loading, text) { if(!button)return;button.disabled=loading;button.dataset.originalText ||= button.textContent;button.textContent=loading?"Please wait…":(text||button.dataset.originalText); }

  function showLogin(mode="login") {
    const isRegister = mode === "register";
    let registerForm = "";
    if (role === "student") {
      registerForm = `<form id="register-form">${field("Student ID","student_id","text","e.g. 2026-001",true,"full")}${field("Full name","name","text","Your full name",true,"full")}${field("Password","password","password","At least 6 characters",true,"full")}<button class="btn btn-primary btn-block" type="submit">Create student account <span>→</span></button></form>`;
    } else if (role === "stall_owner") {
      registerForm = `<form id="register-form">${field("Full name","name","text","Owner / representative name",true,"full")}<div class="form-grid">${field("Username","username","text","Choose a username")}${field("Stall number","stall_number","text","e.g. Stall 2")}</div>${field("Password","password","password","At least 6 characters",true,"full")}<button class="btn btn-primary btn-block" type="submit">Submit registration <span>→</span></button><p class="form-note">Your account remains pending until a Point Manager approves it.</p></form>`;
    }
    const canRegister = role === "student" || role === "stall_owner";
    appRoot().innerHTML = `<div class="login-page"><section class="login-story"><div class="brand"><div class="brand-mark">♻</div><div><div class="brand-name">EcoSwap Canteen</div><span class="brand-sub">BASURA-TO-BAON PROGRAM</span></div></div><div class="story-content"><span class="eyebrow" style="color:#c6e9d3">A cleaner campus starts here</span><h1>Good for the planet.<br>Great for your baon.</h1><p>Bring recyclable materials, earn points, and use your rewards at participating campus canteen stalls.</p><div class="story-points"><div class="story-point"><b>♻</b> Recycle more</div><div class="story-point"><b>✦</b> Earn points</div><div class="story-point"><b>♡</b> Redeem rewards</div></div></div><div class="story-foot">EcoSwap Canteen · Campus recycling rewards</div></section><section class="login-panel"><div class="login-card"><div class="role-label">${cfg.emoji} ${cfg.title}</div><div class="small muted" data-live-clock style="margin:-7px 0 15px"></div><h2>${isRegister?"Create your account":"Welcome back"}</h2><p>${isRegister?"Join the campus recycling rewards program.":esc(cfg.subtitle)}</p><div id="auth-message"></div>${isRegister?registerForm:`<form id="login-form">${field(role === "student" ? "Student ID" : "Username","username","text",role === "student" ? "Enter your student ID" : "Enter your username",true,"full")}${field("Password","password","password","Enter your password",true,"full")}<button class="btn btn-primary btn-block" type="submit">Sign in <span>→</span></button></form>`}${canRegister?`<p class="form-note">${isRegister?"Already have an account?":"New to EcoSwap?"} <span class="text-link" id="auth-switch">${isRegister?"Sign in":"Create an account"}</span></p>`:""}<p class="form-note">For account access issues, contact your Point Manager or Point Leader.</p></div></section></div>`;
    if(window.EcoSwapPasswords) window.EcoSwapPasswords.attach(appRoot());
    document.getElementById("auth-switch")?.addEventListener("click",()=>showLogin(isRegister?"login":"register"));
    document.getElementById("login-form")?.addEventListener("submit", async (event)=>{
      event.preventDefault();const button=event.submitter;setLoading(button,true);
      const fd=new FormData(event.currentTarget);
      try{currentUser=await API.login(fd.get("username"),fd.get("password"));await showShell();}
      catch(error){showAuthError(error.message);setLoading(button,false,"Sign in →");}
    });
    document.getElementById("register-form")?.addEventListener("submit", async (event)=>{
      event.preventDefault();const button=event.submitter;setLoading(button,true);
      const body=Object.fromEntries(new FormData(event.currentTarget).entries());
      const path=role==="student"?"/auth/register/student":"/auth/register/stall-owner";
      try{const result=await api(path,{method:"POST",body:JSON.stringify(body)});showLogin("login");toast(result.message||"Registration submitted.");}
      catch(error){showAuthError(error.message);setLoading(button,false,"Submit registration →");}
    });
  }
  function showAuthError(message){const target=document.getElementById("auth-message");if(target)target.innerHTML=`<div class="form-error">${esc(message)}</div>`;}

  async function showShell(){
    if(!currentUser){const me=await api("/me");currentUser=me;}
    appRoot().innerHTML=`<div class="app-shell"><aside class="sidebar" id="sidebar"><div class="brand"><div class="brand-mark">♻</div><div><div class="brand-name">EcoSwap</div><span class="brand-sub">CANTEEN REWARDS</span></div></div><div class="nav-label">Workspace</div><nav class="nav-list">${cfg.menu.map(([id,icon,label])=>`<button class="nav-item ${id===currentPage?"active":""}" data-page="${id}"><span class="nav-icon">${icon}</span>${label}</button>`).join("")}</nav><div class="sidebar-bottom"><div class="notice"><b>♻ Small acts matter.</b><br><span class="small">Every verified recyclable helps build a cleaner campus.</span></div><div class="sidebar-user"><div class="avatar">${esc(initials(currentUser.name))}</div><div><b>${esc(currentUser.name)}</b><small>${esc(cfg.short)}</small></div></div><button class="nav-item" style="margin-top:8px" data-action="logout"><span class="nav-icon">↪</span>Log out</button></div></aside><main class="main-area"><header class="topbar"><div style="display:flex;align-items:center;gap:12px"><button class="btn btn-outline mobile-menu" id="mobile-menu">☰</button><div><div class="top-title">${cfg.title}</div><div class="small muted">Basura-to-Baon · ${esc(currentUser.name)}</div></div></div><div class="top-right"><span class="clock" data-live-clock></span><span class="role-chip">${cfg.emoji} ${cfg.short}</span></div></header><section class="content" id="view"></section></main></div>`;
    document.getElementById("mobile-menu")?.addEventListener("click",()=>document.getElementById("sidebar").classList.toggle("open"));
    document.querySelectorAll("[data-page]").forEach(button=>button.addEventListener("click",()=>{currentPage=button.dataset.page;document.getElementById("sidebar")?.classList.remove("open");updateNav();renderPage();}));
    document.addEventListener("click", handleActionClick);
    document.addEventListener("submit", handleFormSubmit);
    document.addEventListener("input", handleSearch);
    await renderPage();
  }
  function updateNav(){document.querySelectorAll("[data-page]").forEach(b=>b.classList.toggle("active",b.dataset.page===currentPage));}
  function header(title, subtitle, action=""){return `<div class="page-heading"><div><div class="eyebrow">${cfg.short} workspace</div><h1>${title}</h1><p>${subtitle}</p></div>${action}</div>`;}
  function stat(label,value,icon,foot){return `<div class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${foot||"EcoSwap program"}</div></div>`;}
  function panel(title, content, subtitle="", actions=""){return `<div class="panel"><div class="panel-head"><div><h3>${title}</h3>${subtitle?`<p>${subtitle}</p>`:""}</div><div class="panel-actions">${actions}</div></div>${content}</div>`;}
  function table(rows, columns, emptyTitle="No records yet", emptySub="Your records will appear here."){
    if(!rows?.length)return empty(emptyTitle,emptySub);
    return `<div class="search-row"><span class="small muted">${rows.length} record${rows.length===1?"":"s"}</span><input class="search-input" data-table-search placeholder="Search this table…" aria-label="Search table"></div><div class="table-wrap"><table><thead><tr>${columns.map(c=>`<th>${c.label}</th>`).join("")}</tr></thead><tbody>${rows.map(row=>`<tr>${columns.map(c=>`<td>${typeof c.render==="function"?c.render(row):esc(row[c.key])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  }
  async function renderPage(){
    const view=document.getElementById("view");if(!view)return;
    view.innerHTML=`<div class="empty-state">Loading your workspace…</div>`;
    try{
      let html="";
      if(role==="student")html=await studentPage();
      else if(role==="stall_owner")html=await stallPage();
      else if(role==="point_manager")html=await managerPage();
      else html=await leaderPage();
      view.innerHTML=html;
      if(window.EcoSwapPasswords)window.EcoSwapPasswords.attach(view);
      view.querySelectorAll("form").forEach(form=>{form.noValidate=false;});
    }catch(error){view.innerHTML=`<div class="page-heading"><div><h1>Could not load this page</h1><p>${esc(error.message)}</p></div><button class="btn btn-outline" data-action="reload">Try again</button></div>`;}
  }

  // -------------------------------- Student pages --------------------------------
  async function studentPage(){
    if(currentPage==="overview"){
      const d=await api("/student/dashboard");cache.student=d;
      const tx=d.recent_transactions||[];
      return header("Hello, "+esc(d.profile.name.split(" ")[0])+" 👋","Your recycling journey is adding up. Here's your EcoSwap snapshot.",`<button class="btn btn-primary" data-page="turnin">＋ Turn in materials</button>`)+
        `<div class="stats-grid">${stat("Available points",points(d.profile.balance),"✦","Ready to use at participating stalls")}${stat("Pending turn-ins",d.pending_submissions,"♻","Awaiting Point Manager verification")}${stat("Reward choices",d.stall_items.length,"🛍","Items currently available")}${stat("Participating stalls",d.stalls.length,"🏪","Approved canteen stalls")}</div>`+
        `<div class="two-col">${panel("Recent point activity",table(tx,[{label:"Activity",render:r=>`<strong>${esc(r.cause)}</strong>`},{label:"Points",render:r=>`<b style="color:${r.points_delta>=0?"var(--green)":"var(--danger)"}">${r.points_delta>0?"+":""}${r.points_delta}</b>`},{label:"Date",render:r=>fmtDate(r.created_at)}]),"Every point movement is recorded in your ledger.")}${panel("Your next step",`<div class="notice"><b>Have recyclables to turn in?</b><br>Choose a material and quantity. The Point Manager will verify your turn-in before points are credited.</div><div style="height:12px"></div><button class="btn btn-primary btn-block" data-page="turnin">Submit recyclable turn-in →</button><div style="height:9px"></div><button class="btn btn-outline btn-block" data-page="redeem">Browse canteen rewards</button>`,`Student ID: ${esc(d.profile.student_id||"—")}`)}</div>`;
    }
    if(currentPage==="turnin"){
      const d=await api("/student/dashboard");const submissions=await api("/student/submissions");
      return header("Turn in recyclables","Select the material you brought and enter the quantity. Points are credited after verification.")+
      `${panel("New recyclable submission",`<form data-form="student-turnin"><div class="form-grid">${selectField("Material type","material_id",d.materials.map(i=>({value:i.id,label:`${i.name} · ${i.points} pts / unit`})),"full")}${field("Quantity","quantity","number","Enter quantity",true,"full")}</div><button class="btn btn-primary" type="submit">Submit for verification →</button></form>`,`Choose from the rates set by the Point Leader. Rates may change for future verifications.`)}${panel("My submissions",table(submissions,[{label:"Material",key:"material_name"},{label:"Quantity",key:"quantity"},{label:"Points",render:r=>r.status==="verified"?points(r.points_awarded):"—"},{label:"Status",render:r=>statusPill(r.status)},{label:"Submitted",render:r=>fmtDate(r.created_at)},{label:"Verified by",render:r=>esc(r.verifier_name||"—")}]),"Your turn-in history")}`;
    }
    if(currentPage==="redeem"){
      const d=await api("/student/dashboard");cache.student=d;
      const cards=d.stall_items.map(item=>`<div class="item-card"><div class="item-art">${itemIcon(item.name)}</div><h4>${esc(item.name)}</h4><p>Available at approved canteen stalls</p><div style="display:flex;align-items:center;justify-content:space-between"><span class="points-tag">${points(item.points)}</span><button class="btn btn-soft btn-small" data-action="prefill-redeem" data-item="${item.id}">Redeem</button></div></div>`).join("");
      const stallOptions=d.stalls.map(s=>({value:s.user_id,label:`${s.name} · Stall ${s.stall_number} (${Number(s.weekly_capital).toLocaleString()} capital pts)`}));
      return header("Redeem your points","Choose an item and a stall. Your points are deducted when the redemption is recorded.")+
      `<div class="notice" style="margin-bottom:18px"><b>Your balance: ${points(d.profile.balance)}</b> · The stall's weekly capital must also cover the item cost. A redemption reserves stall capital while the order is pending.</div>`+
      `${panel("Available rewards",`<div class="item-grid">${cards||empty("No rewards available","The Point Leader has not added active stall items yet.")}</div>`,`Point values are fixed at the time of redemption.`)}${panel("Create a redemption",`<form data-form="student-redeem"><div class="form-grid">${selectField("Canteen stall","stall_owner_id",stallOptions,"full")}${selectField("Item","item_id",d.stall_items.map(i=>({value:i.id,label:`${i.name} · ${i.points} pts each` })),"full")}${field("Quantity","quantity","number","1",true,"full")}</div><button class="btn btn-primary" type="submit" ${!d.stalls.length||!d.stall_items.length?"disabled":""}>Confirm redemption →</button></form>`,`A pending order will appear in the selected Stall Owner's portal.`)}`;
    }
    if(currentPage==="activity"){
      const rows=await api("/student/transactions");
      return header("Point activity","A complete history of every point earned and spent. This ledger is read-only.")+
      panel("Transaction history",table(rows,[{label:"Cause",render:r=>`<strong>${esc(r.cause)}</strong>`},{label:"Wallet",render:r=>esc(r.wallet_type)},{label:"Point change",render:r=>`<b style="color:${r.points_delta>0?"var(--green)":"var(--danger)"}">${r.points_delta>0?"+":""}${Number(r.points_delta).toLocaleString()} pts</b>`},{label:"Recorded by",render:r=>esc(r.actor_name||"System")},{label:"Date",render:r=>fmtDate(r.created_at)}]),"Your points are earned only through verified recyclables and spent only through item redemptions.");
    }
    if(currentPage==="feedback")return header("Send feedback","Share a concern or suggestion with the Point Manager and Point Leader.")+panel("New feedback report",`<form data-form="student-feedback">${field("Subject","subject","text","What is this about?",true,"full")}<div class="form-field"><label>Message</label><textarea name="message" required minlength="5" maxlength="3000" placeholder="Tell us what happened or how we can improve…"></textarea></div><button class="btn btn-primary" type="submit">Send feedback →</button></form>`);
    if(currentPage==="profile"){
      const me=await api("/me");const p=me.profile||{};
      return header("My profile","Manage your student information, password, and account.")+`<div class="profile-grid">${panel("Personal information",`<form data-form="student-profile">${field("Full name","name","text",me.name,true,"full")}${field("Student ID","student_id","text",p.student_id||"",true,"full")}<button class="btn btn-primary" type="submit">Save changes</button></form>`)}${panel("Change password",`<form data-form="student-password">${field("Current password","current_password","password","Current password",true,"full")}${field("New password","new_password","password","At least 6 characters",true,"full")}<button class="btn btn-primary" type="submit">Update password</button></form>`)}</div>${panel("Terminate account",`<div class="notice warning">Deleting your student account removes your profile and wallet. Historical transaction and redemption records are retained with identifying account links removed, for audit integrity. This action cannot be undone.</div><div style="height:13px"></div><button class="btn btn-danger" data-action="delete-account">Delete my student account</button>`)}`;
    }
    return empty("Page not found");
  }
  function itemIcon(name){const n=String(name).toLowerCase();if(n.includes("water"))return"💧";if(n.includes("soft"))return"🥤";if(n.includes("biscuit"))return"🍪";if(n.includes("chip"))return"🍟";if(n.includes("note"))return"📓";if(n.includes("pencil"))return"✏️";if(n.includes("pen"))return"🖊️";if(n.includes("ruler"))return"📏";if(n.includes("eraser"))return"🧽";return"🎁";}

  async function accountProfilePage(){
    const me=await api("/me");
    return header("My profile","Update your name and password, or permanently delete your own account.")+
      `<div class="profile-grid">${panel("Personal information",`<form data-form="account-profile">${field("Full name","name","text",me.name,true,"full")}<button class="btn btn-primary" type="submit">Save name</button></form>`)}${panel("Change password",`<form data-form="account-password">${field("Current password","current_password","password","Current password",true,"full")}${field("New password","new_password","password","At least 6 characters",true,"full")}<button class="btn btn-primary" type="submit">Update password</button></form>`)}</div>`+
      panel("Delete my account",`<div class="notice warning">This permanently deletes your ${esc(role.replaceAll("_"," "))} login and profile. Historical submissions, redemptions, and point ledger entries keep their saved names and amounts, but account links are detached. Stall Owners must have no pending redemptions before deletion.</div><div style="height:13px"></div><button class="btn btn-danger" data-action="delete-own-account">Permanently delete my account</button>`);
  }

  // -------------------------------- Stall Owner ----------------------------------
  async function stallPage(){
    if(currentPage==="profile") return accountProfilePage();
    if(currentPage==="overview"){
      const d=await api("/stall/dashboard");cache.stall=d;
      const orders=d.redemptions||[];const pending=orders.filter(r=>r.status==="pending");
      return header("Stall overview","Track your weekly capital and fulfill student reward redemptions.",`<button class="btn btn-primary" data-page="redemptions">View orders →</button>`)+
      `<div class="stats-grid">${stat("Weekly capital",points(d.profile.weekly_capital),"✦","Maximum 5,000 points per week")}${stat("Pending orders",d.pending_redemptions,"▤","Waiting for item handover")}${stat("All redemptions",orders.length,"🛍","Recorded student orders")}${stat("Stall status",esc(d.profile.status),"🏪","Approved stalls can receive orders")}</div>`+
      `<div class="two-col">${panel("Orders to fulfill",table(pending.slice(0,6),[{label:"Student",render:r=>`<strong>${esc(r.student_name)}</strong>`},{label:"Item",render:r=>`${esc(r.item_name)} × ${r.quantity}`},{label:"Points",render:r=>points(r.points_cost_snapshot)},{label:"Date",render:r=>fmtDate(r.created_at)},{label:"Action",render:r=>`<button class="btn btn-primary btn-small" data-action="fulfill" data-id="${r.id}">Give item</button>`}]),"Capital is reserved at the point of redemption.")}${panel("Weekly capital",`<div class="stat-value">${Number(d.profile.weekly_capital||0).toLocaleString()} <span class="small muted">/ 5,000 pts</span></div><div style="height:10px;background:#edf3ef;border-radius:99px;overflow:hidden"><div style="height:100%;width:${Math.min(100,Number(d.profile.weekly_capital||0)/50)}%;background:var(--green);border-radius:99px"></div></div><p class="small muted">Week starts ${esc(d.profile.week_start||"after approval")}. Unused capital does not carry over to the next week.</p><div class="notice">When a student redeems an item, its point cost is reserved from your available capital immediately.</div>` )}</div>`;
    }
    if(currentPage==="redemptions"){
      const rows=await api("/stall/redemptions");
      return header("Student redemptions","Review every student order and confirm when the item has been handed over.")+
      panel("Redemption records",table(rows,[{label:"Student",render:r=>`<strong>${esc(r.student_name)}</strong>`},{label:"Item",render:r=>`${esc(r.item_name)} × ${r.quantity}`},{label:"Point cost",render:r=>points(r.points_cost_snapshot)},{label:"Status",render:r=>statusPill(r.status)},{label:"Received",render:r=>fmtDate(r.created_at)},{label:"Action",render:r=>r.status==="pending"?`<button class="btn btn-primary btn-small" data-action="fulfill" data-id="${r.id}">Confirm handover</button>`:"—"}]),"Pending orders have already reserved stall capital.");
    }
    if(currentPage==="feedback")return header("Send feedback","Send a question, issue, or suggestion to the Point Manager and Point Leader.")+panel("New feedback report",`<form data-form="stall-feedback">${field("Subject","subject","text","What is this about?",true,"full")}<div class="form-field"><label>Message</label><textarea name="message" required minlength="5" maxlength="3000" placeholder="Write your message…"></textarea></div><button class="btn btn-primary" type="submit">Send feedback →</button></form>`);
    return empty("Page not found");
  }

  // -------------------------------- Point Manager --------------------------------
  async function managerPage(){
    if(currentPage==="profile") return accountProfilePage();
    if(currentPage==="overview"){
      const d=await api("/manager/dashboard");cache.manager=d;
      const pending=d.pending_submissions||[];const stalls=d.pending_stalls||[];
      return header("Program overview","Verify student turn-ins, review new stalls, and monitor the point economy.",`<button class="btn btn-outline" data-action="refresh-capital">↻ Refresh weekly capital</button>`)+
      `<div class="stats-grid">${stat("Active students",d.active_students,"🎓","Registered student accounts")}${stat("Pending verifications",pending.length,"♻","Recyclables awaiting review")}${stat("Pending stalls",stalls.length,"🏪","Registrations needing approval")}${stat("Approved stalls",d.approved_stalls.length,"✦","Weekly capital is refreshed automatically")}</div>`+
      `<div class="two-col">${panel("Submissions to verify",table(pending.slice(0,5),[{label:"Student",render:r=>`<strong>${esc(r.student_name)}</strong>`},{label:"Material",key:"material_name"},{label:"Qty",key:"quantity"},{label:"Submitted",render:r=>fmtDate(r.created_at)},{label:"Action",render:r=>`<button class="btn btn-primary btn-small" data-action="verify" data-id="${r.id}">Verify</button>`}]),"Review material counts before awarding points.")}${panel("Stall applications",table(stalls.slice(0,5),[{label:"Stall",render:r=>`<strong>Stall ${esc(r.stall_number)}</strong>`},{label:"Registered",render:r=>fmtDate(r.created_at)},{label:"Action",render:r=>`<button class="btn btn-soft btn-small" data-page="stalls">Review</button>`}]),"Only approved stall owners can receive weekly capital.")}</div>`;
    }
    if(currentPage==="verification"){
      const rows=await api("/manager/submissions?status=pending");
      return header("Verify recyclables","Check each student turn-in. Verified items earn points at the current Point Leader rate.")+
      panel("Pending student submissions",table(rows,[{label:"Student",render:r=>`<strong>${esc(r.student_name)}</strong>`},{label:"Material",key:"material_name"},{label:"Quantity",key:"quantity"},{label:"Submitted",render:r=>fmtDate(r.created_at)},{label:"Actions",render:r=>`<div class="action-row"><button class="btn btn-primary btn-small" data-action="verify" data-id="${r.id}">Verify & award</button><button class="btn btn-danger btn-small" data-action="reject-submission" data-id="${r.id}">Reject</button></div>`}]),"Verification and point credit are completed in one database transaction.");
    }
    if(currentPage==="stalls"){
      const rows=await api("/manager/stalls");
      return header("Stall registrations","Approve, reject, terminate, or permanently delete stall-owner accounts.")+
      panel("Stall owner accounts",table(rows,[{label:"Stall",render:r=>`<strong>Stall ${esc(r.stall_number)}</strong>`},{label:"Owner",render:r=>esc(r.user?.name||"—")},{label:"Username",render:r=>esc(r.user?.username||"—")},{label:"Status",render:r=>statusPill(r.status)},{label:"Weekly capital",render:r=>points(r.weekly_capital)},{label:"Action",render:r=>`<div class="action-row">${r.status==="pending"?`<button class="btn btn-primary btn-small" data-action="stall-decision" data-id="${r.user_id}" data-decision="approve">Approve</button><button class="btn btn-outline btn-small" data-action="stall-decision" data-id="${r.user_id}" data-decision="reject">Reject</button>`:""}${r.user?.status!=="terminated"?`<button class="btn btn-danger btn-small" data-action="manager-terminate-stall" data-id="${r.user_id}" data-name="${esc(r.user?.name||"stall owner")}">Terminate</button>`:""}<button class="btn btn-danger btn-small" data-action="manager-delete-stall" data-id="${r.user_id}" data-name="${esc(r.user?.name||"stall owner")}">Delete permanently</button></div>`}]),"Approved stalls are assigned a weekly 5,000-point capital limit.");
    }
    if(currentPage==="reports"){
      const reports=await api("/manager/reports");
      return header("Reports & exports","Generate date-filtered activity summaries for students and canteen stalls.")+
      `${panel("Generate a report",`<form data-form="manager-report"><div class="form-grid">${selectField("Report view","report_type",[{value:"overview",label:"Program overview"},{value:"students",label:"Student activity"},{value:"stalls",label:"Stall activity"}])}${field("Start date","start_date","date","",false)}${field("End date","end_date","date","",false)}</div><div class="action-row"><button class="btn btn-primary" type="submit">Generate and save report</button><button class="btn btn-outline" type="button" data-action="download-manager-csv">Download CSV</button></div></form>`,`Date filters apply to verified submissions and redemption records.`)}${panel("Previously generated reports",table(reports,[{label:"Type",render:r=>esc(r.report_type)},{label:"Generated by",render:r=>esc(r.generated_by_name)},{label:"Period",render:r=>`${esc(r.start_date||"All time")} – ${esc(r.end_date||"Today")}`},{label:"Points earned",render:r=>points(r.summary?.points_earned)},{label:"Points redeemed",render:r=>points(r.summary?.points_redeemed)},{label:"Created",render:r=>fmtDate(r.created_at)}]),"Saved report history")}`;
    }
    if(currentPage==="feedback"){
      const rows=await api("/manager/feedback");
      return header("Feedback inbox","Read feedback from students and stall owners.")+
      panel("Feedback reports",table(rows,[{label:"From",render:r=>`<strong>${esc(r.sender_name)}</strong><div class="small muted">${esc(r.sender_role)}</div>`},{label:"Subject",key:"subject"},{label:"Message",render:r=>`<span title="${esc(r.message)}">${esc(r.message.slice(0,95))}${r.message.length>95?"…":""}</span>`},{label:"Status",render:r=>statusPill(r.status)},{label:"Date",render:r=>fmtDate(r.created_at)},{label:"Action",render:r=>r.status!=="resolved"?`<button class="btn btn-soft btn-small" data-action="feedback-status" data-id="${r.id}" data-status="resolved">Resolve</button>`:"—"}]),"Both Point Managers and the Point Leader can review feedback.");
    }
    return empty("Page not found");
  }

  // -------------------------------- Point Leader ---------------------------------
  async function leaderPage(){
    if(currentPage==="overview"){
      const d=await api("/leader/dashboard");cache.leader=d;
      return header("Program control center","Set point rates, manage Point Managers, and review the entire EcoSwap program.")+
      `<div class="stats-grid">${stat("Point Managers",d.managers.filter(m=>m.status==="active").length,"♙","Active manager accounts")}${stat("Catalog items",d.items.length,"⚖","Recyclables and canteen rewards")}${stat("Pending stall apps",d.pending_stalls,"🏪","Managers approve registrations")}${stat("Unread feedback",d.unread_feedback,"✉","Student and stall feedback")}</div>`+
      `<div class="two-col">${panel("Recycling point rates",table(d.items.filter(i=>i.type==="recyclable"),[{label:"Material",render:r=>`<strong>${esc(r.name)}</strong>`},{label:"Points per unit",render:r=>points(r.points)},{label:"Status",render:r=>statusPill(r.active?"active":"inactive")}]),"Points are credited only after Manager verification.",`<button class="btn btn-soft btn-small" data-page="items">Manage rates</button>`)}${panel("Canteen reward costs",table(d.items.filter(i=>i.type==="stall_item").slice(0,5),[{label:"Item",render:r=>`<strong>${esc(r.name)}</strong>`},{label:"Point cost",render:r=>points(r.points)},{label:"Status",render:r=>statusPill(r.active?"active":"inactive")}]),"Point values are snapshotted at redemption.",`<button class="btn btn-soft btn-small" data-page="items">Manage items</button>`)}</div>`;
    }
    if(currentPage==="items"){
      const items=await api("/leader/items");
      const rows=items.map(i=>`<tr><td><strong>${esc(i.name)}</strong><div class="small muted">${esc(i.type.replace("_"," "))}</div></td><td><input class="filter-control" style="width:100px;padding:8px" type="number" min="1" value="${i.points}" data-item-points="${i.id}"></td><td>${statusPill(i.active?"active":"inactive")}</td><td><div class="action-row"><button class="btn btn-primary btn-small" data-action="save-item" data-id="${i.id}">Save</button><button class="btn btn-outline btn-small" data-action="toggle-item" data-id="${i.id}" data-active="${!i.active}">${i.active?"Deactivate":"Activate"}</button></div></td></tr>`).join("");
      return header("Point settings","Add recyclable types and stall rewards, then update their point rates at any time.")+
      `${panel("Add a catalog item",`<form data-form="leader-item"><div class="form-grid">${selectField("Category","type",[{value:"recyclable",label:"Recyclable · points earned per unit"},{value:"stall_item",label:"Canteen item · points cost per unit"}])}${field("Name","name","text","e.g. Plastic bottles")}${field("Points","points","number","e.g. 5")}</div><button class="btn btn-primary" type="submit">Add item / rate →</button></form>`,`Existing rates are not changed in past transactions.`)}${panel("Catalog & current rates",rows?`<div class="search-row"><span class="small muted">${items.length} catalog items</span><input class="search-input" data-table-search placeholder="Search catalog…" aria-label="Search catalog"></div><div class="table-wrap"><table><thead><tr><th>Item</th><th>Points / unit</th><th>Status</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty("No catalog items"))}`;
    }
    if(currentPage==="managers"){
      const managers=await api("/leader/managers");
      return header("Point Manager accounts","Create accounts for trusted personnel and terminate access when needed.")+
      `${panel("Create a Point Manager",`<form data-form="leader-manager"><div class="form-grid">${field("Full name","name","text","Manager's name")}${field("Username","username","text","Unique username")}${field("Temporary password","password","password","At least 6 characters",true,"full")}</div><button class="btn btn-primary" type="submit">Create manager account →</button></form>`)}${panel("Manager directory",table(managers,[{label:"Name",render:r=>`<strong>${esc(r.name)}</strong>`},{label:"Username",key:"username"},{label:"Status",render:r=>statusPill(r.status)},{label:"Created",render:r=>fmtDate(r.created_at)},{label:"Action",render:r=>`<div class="action-row">${r.status!=="terminated"?`<button class="btn btn-danger btn-small" data-action="terminate-manager" data-id="${r.id}" data-name="${esc(r.name)}">Terminate</button>`:""}<button class="btn btn-danger btn-small" data-action="delete-manager" data-id="${r.id}" data-name="${esc(r.name)}">Delete permanently</button></div>`}]),"Only the Point Leader can create, terminate, or permanently delete Point Manager accounts. A permanent deletion preserves historical snapshots.")}`;
    }
    if(currentPage==="accounts"){
      const accounts=await api("/leader/accounts");
      const logs=await api("/leader/termination-logs");
      const rows=accounts.map(account=>{
        const accountRole=account.role.replaceAll("_"," ").replace(/\b\w/g,c=>c.toUpperCase());
        const identifier=account.role==="student"?(account.student_id||"—"):(account.role==="stall_owner"?(account.stall_number?`Stall ${account.stall_number}`:"—"):"—");
        const action=`<div class=\"action-row\">${account.status!=="terminated"?`<button class=\"btn btn-danger btn-small\" data-action=\"terminate-account\" data-id=\"${esc(account.id)}\" data-name=\"${esc(account.name)}\" data-role=\"${esc(accountRole)}\">Terminate</button>`:""}${account.role==="point_manager"?`<button class=\"btn btn-danger btn-small\" data-action=\"delete-manager\" data-id=\"${esc(account.id)}\" data-name=\"${esc(account.name)}\">Delete permanently</button>`:""}</div>`;
        return `<tr><td><strong>${esc(account.name)}</strong></td><td>${esc(accountRole)}</td><td>${esc(account.username)}</td><td>${esc(identifier)}</td><td>${statusPill(account.status)}</td><td>${fmtDate(account.created_at)}</td><td>${action}</td></tr>`;
      }).join("");
      const accountTable=accounts.length?`<div class=\"search-row\"><span class=\"small muted\">${accounts.length} accounts</span><input class=\"search-input\" data-table-search placeholder=\"Search name, username, role, or ID…\" aria-label=\"Search accounts\"></div><div class=\"table-wrap\"><table><thead><tr><th>Name</th><th>Role</th><th>Username</th><th>Student ID / Stall</th><th>Status</th><th>Registered</th><th>Action</th></tr></thead><tbody>${rows}</tbody></table></div>`:empty("No accounts found","Student, Stall Owner, and Point Manager accounts will appear here.");
      return header("Account management","Review registered users and terminate accounts involved in improper or fraudulent submissions.")+ 
        `${panel("Registered accounts",accountTable,"Only the Point Leader can terminate these accounts. A reason is required and historical records are retained.")}`+
        `${panel("Account termination history",table(logs,[{label:"Account",render:r=>`<strong>${esc(r.target_name)}</strong><div class=\"small muted\">${esc(r.target_username)}</div>`},{label:"Role",render:r=>esc(String(r.target_role||"").replaceAll("_"," "))},{label:"Action",render:r=>statusPill(r.action_type||"terminated")},{label:"Reason",render:r=>`<span title=\"${esc(r.reason)}\">${esc(r.reason)}</span>`},{label:"Terminated by",render:r=>esc(r.terminated_by_name||"Point Leader")},{label:"Date",render:r=>fmtDate(r.created_at)}]),"An audit record is created for every termination.")}`;
    }

    if(currentPage==="reports"){
      const reports=await api("/leader/reports");
      return header("Program reports","Access the reports generated by Point Managers and export program activity.")+
      `${panel("Export program activity",`<form data-form="leader-report"><div class="form-grid">${selectField("Report view","report_type",[{value:"overview",label:"Program overview"},{value:"students",label:"Student activity"},{value:"stalls",label:"Stall activity"}])}${field("Start date","start_date","date","",false)}${field("End date","end_date","date","",false)}</div><button class="btn btn-primary" type="submit">Download CSV report</button></form>`)}${panel("Reports generated by Point Managers",table(reports,[{label:"Report",render:r=>`<strong>${esc(r.report_type)}</strong>`},{label:"Generated by",key:"generated_by_name"},{label:"Period",render:r=>`${esc(r.start_date||"All time")} – ${esc(r.end_date||"Today")}`},{label:"Materials",render:r=>Number(r.summary?.materials_collected||0).toLocaleString()},{label:"Points earned",render:r=>points(r.summary?.points_earned)},{label:"Points redeemed",render:r=>points(r.summary?.points_redeemed)},{label:"Created",render:r=>fmtDate(r.created_at)}]),"Manager-generated reports are retained for the Point Leader.")}`;
    }
    if(currentPage==="feedback"){
      const rows=await api("/leader/feedback");
      return header("Feedback center","Review feedback reports submitted by students and stall owners.")+
      panel("All feedback reports",table(rows,[{label:"From",render:r=>`<strong>${esc(r.sender_name)}</strong><div class="small muted">${esc(r.sender_role)}</div>`},{label:"Subject",key:"subject"},{label:"Message",render:r=>`<span title="${esc(r.message)}">${esc(r.message.slice(0,95))}${r.message.length>95?"…":""}</span>`},{label:"Status",render:r=>statusPill(r.status)},{label:"Date",render:r=>fmtDate(r.created_at)},{label:"Action",render:r=>r.status!=="resolved"?`<button class="btn btn-soft btn-small" data-action="leader-feedback-status" data-id="${r.id}">Resolve</button>`:"—"}]),"Feedback is visible to the Point Manager and Point Leader.");
    }
    return empty("Page not found");
  }

  // ---------------------------------- Actions ------------------------------------
  async function handleActionClick(event){
    const pageButton=event.target.closest("[data-page]");
    if(pageButton && !pageButton.classList.contains("nav-item")){
      currentPage=pageButton.dataset.page;updateNav();await renderPage();return;
    }
    const button=event.target.closest("[data-action]");if(!button)return;
    const action=button.dataset.action;const id=button.dataset.id;
    try{
      if(action==="logout"){
        await API.logout();currentUser=null;currentPage="overview";document.removeEventListener("click",handleActionClick);document.removeEventListener("submit",handleFormSubmit);showLogin();return;
      }
      if(action==="delete-own-account"){
        const password=prompt("Enter your current password to permanently delete your account:");
        if(password===null)return;
        if(!confirm("Permanently delete your account? This cannot be undone."))return;
        await api("/account/self",{method:"DELETE",body:JSON.stringify({current_password:password})});
        localStorage.removeItem(API.tokenKey);currentUser=null;currentPage="overview";showLogin();toast("Your account has been permanently deleted.");return;
      }
      if(action==="manager-terminate-stall"||action==="manager-delete-stall"||action==="delete-manager"){
        const name=button.dataset.name||"this account";
        const reason=prompt(`Enter a reason (at least 10 characters) for ${action==="manager-terminate-stall"?"terminating": "permanently deleting"} ${name}:`);
        if(reason===null)return;
        if(reason.trim().length<10){toast("Please provide a reason of at least 10 characters.",true);return;}
        const permanent=action!=="manager-terminate-stall";
        if(!confirm(`${permanent?"Permanently delete":"Terminate"} ${name}? ${permanent?"Historical records will retain snapshots, but the account cannot be restored.":"The account will lose login access."}`))return;
        if(action==="manager-terminate-stall") await api(`/manager/stalls/${id}/terminate`,{method:"POST",body:JSON.stringify({reason:reason.trim()})});
        else if(action==="manager-delete-stall") await api(`/manager/stalls/${id}`,{method:"DELETE",body:JSON.stringify({reason:reason.trim()})});
        else await api(`/leader/managers/${id}`,{method:"DELETE",body:JSON.stringify({reason:reason.trim()})});
        toast(permanent?"Account permanently deleted.":"Account terminated.");await renderPage();return;
      }
      if(action==="reload"){await renderPage();return;}
      if(action==="verify"){
        if(!confirm("Verify this recyclable submission and award the calculated points?"))return;
        setLoading(button,true);const result=await api(`/manager/submissions/${id}/verify`,{method:"POST",body:"{}"});toast(`${result.points_awarded||""} points awarded successfully.`);await renderPage();return;
      }
      if(action==="reject-submission"){
        if(!confirm("Reject this submission? No points will be awarded."))return;
        await api(`/manager/submissions/${id}/reject`,{method:"POST",body:"{}"});toast("Submission rejected.");await renderPage();return;
      }
      if(action==="stall-decision"){
        const decision=button.dataset.decision;
        if(!confirm(`${decision==="approve"?"Approve":"Reject"} this stall registration?`))return;
        await api(`/manager/stalls/${id}/decision`,{method:"POST",body:JSON.stringify({decision})});toast(`Stall ${decision}d.`);await renderPage();return;
      }
      if(action==="refresh-capital"){
        const result=await api("/manager/capital/refresh",{method:"POST",body:"{}"});toast(result.refreshed_stalls+" stall(s) refreshed.");await renderPage();return;
      }
      if(action==="fulfill"){
        if(!confirm("Confirm that you have handed the item to the student?"))return;
        await api(`/stall/redemptions/${id}/fulfill`,{method:"POST",body:"{}"});toast("Item handover recorded.");await renderPage();return;
      }
      if(action==="delete-account"){
        const confirmed=confirm("Permanently delete your student account and profile? This cannot be undone.");if(!confirmed)return;
        const second=prompt("Type DELETE to confirm account termination:");if(second!=="DELETE")return toast("Account deletion cancelled.");
        await api("/student/account",{method:"DELETE"});localStorage.removeItem(API.tokenKey);currentUser=null;showLogin();toast("Your student profile has been deleted.");return;
      }
      if(action==="prefill-redeem"){
        currentPage="redeem";await renderPage();setTimeout(()=>{const select=document.querySelector('[name="item_id"]');if(select)select.value=button.dataset.item;document.querySelector('[name="quantity"]')?.focus();},50);return;
      }
      if(action==="feedback-status"||action==="leader-feedback-status"){
        const base=action==="feedback-status"?"/manager":"/leader";
        await api(`${base}/feedback/${id}/status`,{method:"POST",body:JSON.stringify({status:"resolved"})});toast("Feedback marked resolved.");await renderPage();return;
      }
      if(action==="save-item"){
        const tr=button.closest("tr");const value=tr.querySelector(`[data-item-points="${id}"]`).value;
        await api(`/leader/items/${id}`,{method:"PATCH",body:JSON.stringify({points:Number(value)})});toast("Point rate saved. Past transactions are unchanged.");await renderPage();return;
      }
      if(action==="toggle-item"){
        const active=button.dataset.active==="true";
        await api(`/leader/items/${id}`,{method:"PATCH",body:JSON.stringify({active})});toast(active?"Item activated.":"Item deactivated.");await renderPage();return;
      }
      if(action==="terminate-manager" || action==="terminate-account"){
        const accountName=button.dataset.name || "this account";
        const accountRole=button.dataset.role || "Point Manager";
        const reason=prompt(`Enter the reason for terminating ${accountRole}: ${accountName}.\n\nThis reason will be saved in the termination audit history (minimum 10 characters).`);
        if(reason===null)return;
        if(reason.trim().length<10){toast("Please provide a termination reason of at least 10 characters.",true);return;}
        if(!confirm(`Terminate ${accountRole} account for ${accountName}? The account will lose access, but historical records will be preserved.`))return;
        await api(`/leader/accounts/${id}/terminate`,{method:"POST",body:JSON.stringify({reason:reason.trim()})});
        toast("Account terminated. Audit history saved and existing records preserved.");
        await renderPage();
        return;
      }
      if(action==="download-manager-csv"){
        const form=document.querySelector('[data-form="manager-report"]');const fd=new FormData(form);const qs=new URLSearchParams({type:fd.get("report_type")||"overview"});if(fd.get("start_date"))qs.set("start_date",fd.get("start_date"));if(fd.get("end_date"))qs.set("end_date",fd.get("end_date"));
        await API.downloadCSV(`/manager/reports.csv?${qs}`,`ecoswap-${qs.get("type")}.csv`);return;
      }
    }catch(error){toast(error.message,true);}
  }
  async function handleFormSubmit(event){
    const form=event.target.closest("form[data-form]");if(!form)return;
    event.preventDefault();const button=event.submitter;setLoading(button,true);
    const fd=new FormData(form);const data=Object.fromEntries(fd.entries());
    try{
      const kind=form.dataset.form;
      if(kind==="student-turnin"){
        data.quantity=Number(data.quantity);await api("/student/submissions",{method:"POST",body:JSON.stringify(data)});toast("Turn-in submitted for Manager verification.");await renderPage();
      }else if(kind==="student-redeem"){
        data.quantity=Number(data.quantity);const result=await api("/student/redemptions",{method:"POST",body:JSON.stringify(data)});toast(`Redemption recorded. ${points(result.points_spent)} spent.`);await renderPage();
      }else if(kind==="student-feedback"||kind==="stall-feedback"){
        const path=kind==="student-feedback"?"/student/feedback":"/stall/feedback";await api(path,{method:"POST",body:JSON.stringify(data)});form.reset();toast("Feedback sent to the Point Manager and Point Leader.");
      }else if(kind==="account-profile"){
        await api("/account/profile",{method:"PATCH",body:JSON.stringify(data)});toast("Your name has been updated.");window.location.reload();
      }else if(kind==="account-password"){
        await api("/account/password",{method:"PATCH",body:JSON.stringify(data)});form.reset();toast("Your password has been changed.");
      }else if(kind==="student-profile"){
        await api("/student/profile",{method:"PATCH",body:JSON.stringify(data)});toast("Profile updated. Log in again with your new Student ID if it changed.");await renderPage();
      }else if(kind==="student-password"){
        await api("/student/password",{method:"PATCH",body:JSON.stringify(data)});form.reset();toast("Password changed successfully.");
      }else if(kind==="manager-report"){
        if(data.start_date&&data.end_date&&data.start_date>data.end_date)throw new Error("Start date cannot be after end date.");
        const report=await api("/manager/reports",{method:"POST",body:JSON.stringify(data)});toast("Report generated and saved.");await renderPage();
      }else if(kind==="leader-item"){
        data.points=Number(data.points);await api("/leader/items",{method:"POST",body:JSON.stringify(data)});toast("Catalog item created.");await renderPage();
      }else if(kind==="leader-manager"){
        await api("/leader/managers",{method:"POST",body:JSON.stringify(data)});toast("Point Manager account created.");await renderPage();
      }else if(kind==="leader-report"){
        if(data.start_date&&data.end_date&&data.start_date>data.end_date)throw new Error("Start date cannot be after end date.");
        const qs=new URLSearchParams({type:data.report_type||"overview"});if(data.start_date)qs.set("start_date",data.start_date);if(data.end_date)qs.set("end_date",data.end_date);
        await API.downloadCSV(`/leader/reports.csv?${qs}`,`ecoswap-${qs.get("type")}.csv`);toast("CSV report downloaded.");
      }
    }catch(error){toast(error.message,true);setLoading(button,false);}
  }
  function handleSearch(event){
    const input=event.target.closest("[data-table-search]");if(!input)return;
    const table=input.closest(".panel").querySelector("tbody");if(!table)return;
    const term=input.value.toLowerCase();table.querySelectorAll("tr").forEach(row=>{row.style.display=row.textContent.toLowerCase().includes(term)?"":"none";});
  }

  window.addEventListener("ecoswap:session-expired",()=>{currentUser=null;showLogin();toast("Session expired. Please sign in again.",true);});
  async function boot(){
    window.EcoSwapClock?.start();
    if(localStorage.getItem(API.tokenKey)){
      try{currentUser=await api("/me");await showShell();return;}
      catch(error){localStorage.removeItem(API.tokenKey);}
    }
    showLogin();
  }
  document.addEventListener("DOMContentLoaded",boot);
})();

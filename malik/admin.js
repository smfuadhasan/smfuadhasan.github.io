const V = "https://www.gstatic.com/firebasejs/10.12.2/";
const $ = id => document.getElementById(id);
const say = t => { $("status").textContent = t; };
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const button = (text, onclick, cls = "") => el("button", { type: "button", className: "btn " + cls, textContent: text, onclick });

// [key, label, type]; type: text (default), area, lines, check, or a list of choices
const profile = [["name","Name"],["title","Title"],["tagline","Tagline","area"],["about_short","Short about (home page)","area"],["about","Full about (CV page)","area"],["photo","Photo link"],["cv_download","CV download link"],["same_as","Your other profile links (one per line)","lines"]];
const lists = {
  contact: ["Contact", [["label","Label"],["url","Link"]]],
  experience: ["Experience", [["role","Role"],["org","Organisation"],["url","Organisation link"],["period","Period"],["place","Place"],["note","Department or project (optional)"],["duties","Main responsibilities (one per line)","lines"]]],
  education: ["Education", [["degree","Degree"],["at","Institution"],["year","Year"]]],
  training: ["Training", [["title","Title"],["by","Organiser and duration"]]],
  skills: ["Skills", [["group","Group"],["items","Skills (one per line)","lines"]]],
  projects: ["Projects", [["title","Title"],["summary","Short summary","area"],["details","Full details","area"],["url","External link"],["slug","Address name (leave as is once shared)"]]],
  tools: ["Tools", [["title","Title"],["status","Short status badge (for example: Published, In testing)"],["summary","Short description (one or two sentences, shown on the card)","area"],["details","Full description (shown on the tool's own page)","area"],["url","Main link (shows an Open button)"],["slug","Address name (leave as is once shared)"]]],
  cert_categories: ["Certificate categories", [["name","Category name"]]],
  certifications: ["Certifications", [["group","Category","categories"],["title","Title"],["by","Issuer"],["url","Verification link"],["preview","Preview link (image, PDF or Drive file)"]]],
  publications: ["Publications", [["title","Title"],["url","Link"]]],
  gallery: ["Gallery", [["src","Picture link"],["caption","Caption"]]]
};
const postFields = [["title","Title"],["category","Category",["Articles","Research","Poems"]],["date","Date (YYYY-MM-DD)"],["body","Text","area"],["published","Published (visible on the site)","check"]];

let db, fs, content, current = "profile", dirty = false;
const titleKey = { contact: "label", experience: "role", education: "degree", training: "title", skills: "group", projects: "title", tools: "title", certifications: "title", cert_categories: "name", publications: "title", gallery: "caption" };
const view = {};               // search text and category filter, remembered for each tab
const opened = new WeakSet();  // entries you have expanded stay open while you reorder

// Make certificate categories consistent: one list of categories, every certificate pointing at one of them
function prepareContent() {
  const norm = s => String(s || "").split(/\s+/).join(" ").trim();
  const cats = (content.cert_categories || []).filter(c => c && norm(c.name)).map(c => ({ name: norm(c.name) }));
  const seen = new Map();
  cats.forEach(c => { if (!seen.has(c.name.toLowerCase())) seen.set(c.name.toLowerCase(), c.name); });
  content.certifications = content.certifications || [];
  content.certifications.forEach(c => {
    const g = norm(c.group);
    if (!g) { c.group = ""; return; }
    if (!seen.has(g.toLowerCase())) { seen.set(g.toLowerCase(), g); cats.push({ name: g }); }
    c.group = seen.get(g.toLowerCase());
  });
  content.cert_categories = cats.filter((c, i) => cats.findIndex(d => d.name.toLowerCase() === c.name.toLowerCase()) === i);
}

// Formatting: the same rules the site build uses (HTML is never passed through)
const ALLOWED = /^(https?:\/\/|mailto:|tel:|\/|#)/i;
const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function inlineMd(text) {
  const keep = [], stash = h => "\u0000" + (keep.push(h) - 1) + "\u0000";
  let t = esc(text);
  t = t.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (m, label, url) => {
    url = url.replace(/&amp;/g, "&");
    return ALLOWED.test(url) ? stash('<a href="' + esc(url).replace(/"/g, "&quot;") + '">' + label + "</a>") : label;
  });
  t = t.replace(/`([^`\n]+)`/g, (m, c) => stash("<code>" + c + "</code>"));
  t = t.replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/(?<![*\p{L}\p{N}_])\*(?![\s*])(.+?)(?<![\s*])\*(?![*\p{L}\p{N}_])/gu, "<em>$1</em>");
  return t.replace(/\u0000(\d+)\u0000/g, (m, i) => keep[+i]);
}
function mdToHtml(text) {
  const lines = String(text).replace(/\r\n/g, "\n").split("\n"), out = [];
  let para = [], i = 0;
  const flush = () => { if (para.length) out.push("<p>" + para.map(inlineMd).join("<br>") + "</p>"); para = []; };
  while (i < lines.length) {
    const l = lines[i].replace(/\s+$/, "");
    if (!l.trim()) { flush(); i++; continue; }
    let m = l.match(/^(#{1,3})\s+(.+)/);
    if (m) { flush(); const n = m[1].length + 1; out.push(`<h${n}>${inlineMd(m[2])}</h${n}>`); i++; continue; }
    if (/^(-{3,}|\*{3,})$/.test(l.trim())) { flush(); out.push("<hr>"); i++; continue; }
    const kinds = { ul: /^[-*]\s+/, ol: /^\d+[.)]\s+/, quote: /^>\s?/ };
    const kind = Object.keys(kinds).find(k => kinds[k].test(l));
    if (kind) {
      flush(); const items = [];
      while (i < lines.length && kinds[kind].test(lines[i].replace(/\s+$/, ""))) { items.push(lines[i].replace(/\s+$/, "").replace(kinds[kind], "")); i++; }
      out.push(kind === "quote" ? "<blockquote><p>" + items.map(inlineMd).join("<br>") + "</p></blockquote>" : `<${kind}>` + items.map(x => "<li>" + inlineMd(x) + "</li>").join("") + `</${kind}>`);
      continue;
    }
    para.push(l); i++;
  }
  flush();
  return out.join("");
}

function richField(obj, key, label, rows) {
  const input = el("textarea", { rows, value: obj[key] || "" });
  const preview = el("div", { className: "pv prose", hidden: true });
  const send = () => input.dispatchEvent(new Event("input"));
  const wrap = (before, after, sample) => {
    const a = input.selectionStart, b = input.selectionEnd, chosen = input.value.slice(a, b) || sample;
    input.setRangeText(before + chosen + after, a, b, "end");
    input.focus(); input.setSelectionRange(a + before.length, a + before.length + chosen.length); send();
  };
  const prefix = make => {
    const a = input.value.lastIndexOf("\n", input.selectionStart - 1) + 1;
    let b = input.value.indexOf("\n", input.selectionEnd); if (b < 0) b = input.value.length;
    const block = input.value.slice(a, b).split("\n").map(make).join("\n");
    input.setRangeText(block, a, b, "end"); input.focus(); send();
  };
  input.oninput = () => { dirty = true; obj[key] = input.value; if (!preview.hidden) preview.innerHTML = mdToHtml(input.value); };
  const tool = (text, title, fn) => { const b = button(text, fn); b.title = title; b.classList.add("tool"); return b; };
  const bar = el("div", { className: "row" },
    tool("B", "Bold", () => wrap("**", "**", "bold text")),
    tool("I", "Italic", () => wrap("*", "*", "italic text")),
    tool("Link", "Link", () => { const a = input.selectionStart, shown = input.value.slice(a, input.selectionEnd) || "link text"; input.setRangeText(`[${shown}](https://)`, a, input.selectionEnd, "end"); input.focus(); const p = a + shown.length + 3; input.setSelectionRange(p + 8, p + 8); send(); }),
    tool("Heading", "Heading", () => prefix(x => x.replace(/^#+\s*/, "").replace(/^/, "## "))),
    tool("• List", "Bullet list", () => prefix(x => "- " + x.replace(/^[-*]\s+/, ""))),
    tool("1. List", "Numbered list", () => { let n = 0; prefix(x => ++n + ". " + x.replace(/^\d+[.)]\s+/, "")); }),
    tool("Quote", "Quote", () => prefix(x => "> " + x.replace(/^>\s?/, ""))),
    tool("Preview", "Show or hide the preview", () => { preview.hidden = !preview.hidden; if (!preview.hidden) preview.innerHTML = mdToHtml(input.value); }));
  return el("div", { className: "rich" }, el("span", { className: "cap", textContent: label }), bar, input,
    el("small", { className: "hint", textContent: "Formatting: **bold**  *italic*  [text](https://link)  ## heading  - list  > quote. A new line stays a new line, so poems keep their lines." }), preview);
}

function field(obj, [key, label, type]) {
  if (type === "area") return richField(obj, key, label, key === "body" ? 16 : 5);
  let input;
  if (type === "categories") {
    const names = (content.cert_categories || []).map(c => c.name);
    if (obj[key] && !names.includes(obj[key])) names.push(obj[key]);
    input = el("select", {}, el("option", { value: "", textContent: "(no category)" }), ...names.map(n => el("option", { value: n, textContent: n })));
    input.value = obj[key] || "";
    input.onchange = () => { dirty = true; obj[key] = input.value; };
    return el("label", {}, label, input);
  }
  if (Array.isArray(type)) input = el("select", {}, ...type.map(o => el("option", { textContent: o })));
  else if (type === "area" || type === "lines") input = el("textarea", { rows: key === "body" ? 14 : 4 });
  else input = el("input", { type: type === "check" ? "checkbox" : "text" });
  if (type === "check") input.checked = !!obj[key];
  else input.value = type === "lines" ? (obj[key] || []).join("\n") : obj[key] || (Array.isArray(type) ? type[0] : "");
  if (Array.isArray(type) && !obj[key]) obj[key] = type[0];
  input.oninput = input.onchange = () => {
    dirty = true;
    obj[key] = type === "check" ? input.checked : type === "lines" ? input.value.split("\n").map(s => s.trim()).filter(Boolean) : input.value;
  };
  return type === "check" ? el("label", {}, input, label) : el("label", {}, label, input);
}

async function saveContent() {
  try {
    say("Saving…");
    await fs.setDoc(fs.doc(db, "site", "content"), content);
    dirty = false;
    say("Saved. The public site updates at the next build (up to 6 hours, or run it now on GitHub).");
  } catch (e) { say("Not saved: " + e.message); }
}

function show(key) {
  current = key;
  const box = $("editor"); box.replaceChildren();
  for (const b of $("tabs").children) b.classList.toggle("on", b.dataset.key === key);
  if (key === "posts") return showPosts();
  if (key === "backup") return showBackup();
  if (key === "profile") {
    box.append(...profile.map(f => field(content, f)));
  } else {
    const items = content[key] || (content[key] = []);
    const state = view[key] || (view[key] = { text: "", cat: "" });
    const list = el("div"), count = el("small", { className: "hint" });
    const shown = () => items.map((it, i) => i).filter(i => {
      const it = items[i];
      if (state.text && !JSON.stringify(Object.values(it)).toLowerCase().includes(state.text.toLowerCase())) return false;
      if (key === "certifications" && state.cat) return state.cat === "__none" ? !it.group : it.group === state.cat;
      return true;
    });
    const redraw = () => {
      const visible = shown();
      count.textContent = `Showing ${visible.length} of ${items.length}`;
      const swap = (i, dir) => { const j = visible[visible.indexOf(i) + dir]; if (j === undefined) return; [items[i], items[j]] = [items[j], items[i]]; dirty = true; redraw(); };
      const edge = (i, top) => { const [it] = items.splice(i, 1); if (top) items.unshift(it); else items.push(it); dirty = true; redraw(); };
      list.replaceChildren(...visible.map(i => {
        const item = items[i];
        const name = el("span"), tag = el("small", { className: "meta" });
        const label = () => { name.textContent = item[titleKey[key]] || "(untitled)"; tag.textContent = key === "certifications" && item.group ? " · " + item.group : ""; };
        label();
        const remove = button("Remove", () => {
          if (!confirm("Remove this entry?")) return;
          if (key === "cert_categories") content.certifications.forEach(c => { if (c.group === item.name) c.group = ""; });
          items.splice(i, 1); dirty = true; redraw();
        }, "danger");
        const box = el("details", { className: "entry", open: opened.has(item) }, el("summary", {}, name, tag),
          el("fieldset", {}, ...lists[key][1].map(f => field(item, f)),
            el("div", { className: "row" }, button("Move up", () => swap(i, -1)), button("Move down", () => swap(i, 1)),
              button("To top", () => edge(i, true)), button("To bottom", () => edge(i, false)), remove)));
        box.ontoggle = () => { if (box.open) opened.add(item); else opened.delete(item); };
        box.addEventListener("input", label); box.addEventListener("change", label);
        if (key === "cert_categories") {  // renaming a category renames it on its certificates too
          const input = box.querySelector("input"); let prev = item.name;
          input.addEventListener("input", () => { content.certifications.forEach(c => { if (c.group === prev) c.group = input.value; }); prev = input.value; });
        }
        return box;
      }));
    };
    const search = el("input", { type: "search", placeholder: "Search this list", value: state.text, oninput: () => { state.text = search.value; redraw(); } });
    const bar = el("div", { className: "filters" }, search);
    if (key === "certifications") {
      const pick = el("select", { onchange: () => { state.cat = pick.value; redraw(); } },
        el("option", { value: "", textContent: "All categories" }), ...content.cert_categories.map(c => el("option", { value: c.name, textContent: c.name })), el("option", { value: "__none", textContent: "(no category)" }));
      pick.value = state.cat; bar.append(pick);
    }
    box.append(bar, count, list);
    redraw();
    box.append(el("div", { className: "row" }, button("Add new (at top)", () => {
      const it = key === "certifications" && state.cat && state.cat !== "__none" ? { group: state.cat } : {};
      items.unshift(it); opened.add(it); state.text = ""; dirty = true; show(key);
    })));
  }
  box.append(el("div", { className: "row" }, button("Save changes", saveContent, "primary")));
}

function showBackup() {
  const file = el("input", { type: "file", accept: "application/json,.json" });
  file.onchange = async () => {
    try {
      const data = JSON.parse(await file.files[0].text());
      if (!data || typeof data !== "object" || Array.isArray(data) || !data.name) throw new Error("this is not a site content file");
      delete data.posts;
      if (!confirm("Replace everything in the panel with the contents of this file? Nothing is published until you press Save changes.")) { file.value = ""; return; }
      content = data; prepareContent(); dirty = true;
      say("File loaded. Check the tabs, then press Save changes below.");
    } catch (e) { say("Could not load the file: " + e.message); }
  };
  $("editor").replaceChildren(
    el("p", { textContent: "Backup: download everything in the panel as a file you can keep. Writing posts are not included; they are stored separately." }),
    el("div", { className: "row" }, button("Download backup", () => {
      const link = el("a", { href: URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: "application/json" })), download: "site-content-" + new Date().toLocaleDateString("en-CA") + ".json" });
      link.click(); URL.revokeObjectURL(link.href);
    }, "primary")),
    el("p", { textContent: "Import: load a content file into the panel. This replaces the current contents here." }),
    file,
    el("div", { className: "row" }, button("Save changes", saveContent, "primary")));
}

async function showPosts() {
  const box = $("editor");
  try {
    const snap = await fs.getDocs(fs.collection(db, "posts"));
    if (current !== "posts") return;
    const posts = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    box.replaceChildren(el("div", { className: "row" }, button("Write new post", () => editPost({ date: new Date().toLocaleDateString("en-CA"), published: false }), "primary")),
      ...posts.map(p => el("div", { className: "row" }, button(p.title || "(no title)", () => editPost(p)), el("span", { className: "meta", textContent: `${p.category} · ${p.published ? "published" : "draft"}` }))));
  } catch (e) { say("Could not load posts: " + e.message); }
}

function editPost(post) {
  const { id, ...data } = post;
  const slug = (data.title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  let docId = id;
  $("editor").replaceChildren(...postFields.map(f => field(data, f)), el("div", { className: "row" },
    button("Save post", async () => {
      if (!data.title || !data.body) return say("A post needs a title and text.");
      const made = data.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
      docId = docId || (made ? made + "-" : "post-") + Date.now().toString(36);
      try { await fs.setDoc(fs.doc(db, "posts", docId), data); dirty = false; say("Post saved."); }
      catch (e) { say("Not saved: " + e.message); }
    }, "primary"),
    button("Back to list", () => show("posts")),
    button("Delete", async () => {
      if (!docId || !confirm("Delete this post for good?")) return;
      try { await fs.deleteDoc(fs.doc(db, "posts", docId)); dirty = false; show("posts"); }
      catch (e) { say("Not deleted: " + e.message); }
    }, "danger")));
}

// First run only: read the starting content. The GitHub copy is the fallback if Pages does not serve _src.
async function loadStarter() {
  for (const url of ["/_src/content.json", "https://raw.githubusercontent.com/smfuadhasan/smfuadhasan.github.io/main/_src/content.json"]) {
    const reply = await fetch(url, { cache: "no-store" });
    if (!reply.ok) continue;
    const data = await reply.json();
    delete data.posts;
    return data;
  }
  throw new Error("could not load _src/content.json");
}

async function start() {
  const config = await (await fetch("config.json", { cache: "no-store" })).json();
  if (!config.apiKey || !config.projectId) return say("Firebase is not connected yet. Fill in malik/config.json first.");
  const [app, auth] = await Promise.all([import(V + "firebase-app.js"), import(V + "firebase-auth.js")]);
  fs = await import(V + "firebase-firestore.js");
  const firebase = app.initializeApp(config);
  db = fs.getFirestore(firebase);
  const session = auth.getAuth(firebase);
  const fail = e => say("Sign-in failed: " + (/invalid-credential|wrong-password|user-not-found|invalid-email/.test(e.code) ? "wrong email or password." : e.message));
  $("login").onclick = () => auth.signInWithPopup(session, new auth.GoogleAuthProvider()).catch(fail);
  // Email and password form, for signing in on other devices without your personal Google account
  const email = el("input", { type: "email", autocomplete: "username" });
  const password = el("input", { type: "password", autocomplete: "current-password" });
  const form = el("form", { id: "emailLogin", onsubmit: ev => { ev.preventDefault(); auth.signInWithEmailAndPassword(session, email.value.trim(), password.value).catch(fail); } },
    el("label", {}, "Admin email", email), el("label", {}, "Password", password), el("button", { type: "submit", className: "btn primary", textContent: "Sign in" }));
  auth.onAuthStateChanged(session, async user => {
    $("login").hidden = !!user;
    form.hidden = !!user;
    password.value = "";
    $("panel").hidden = true;
    $("who").replaceChildren();
    if (!user) { $("login").after(form); return say("Please sign in."); }
    $("who").append(button("Sign out", () => auth.signOut(session)));
    try {
      // reading posts is owner-only, so this also checks that the right account signed in
      await fs.getDocs(fs.collection(db, "posts"));
      const saved = await fs.getDoc(fs.doc(db, "site", "content"));
      content = saved.exists() ? saved.data() : await loadStarter();
      prepareContent();
      $("tabs").replaceChildren(...[["profile","Profile"], ...Object.entries(lists).map(([k, v]) => [k, v[0]]), ["posts","Writing"], ["backup","Backup and import"]].map(([k, t]) => {
        const b = button(t, () => show(k)); b.dataset.key = k; return b;
      }));
      $("panel").hidden = false;
      say(saved.exists() ? "Signed in." : "Signed in. Your current site content is loaded. Press Save changes once to store it.");
      show("profile");
    } catch (e) { say(`No access for ${user.email || user.uid}: ${e.message}`); }
  });
}
addEventListener("beforeunload", e => { if (dirty) e.preventDefault(); });
start().catch(e => say("Could not start: " + e.message));

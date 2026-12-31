// طبقة المزامنة: تسجيل الدخول + قاعدة البيانات + رفع الملفات على Supabase
(() => {
  const cfg = window.DAFTAR_CONFIG || {};
  const urls = new Map();
  window.fileURL = id => urls.get(id) || "";

  const screen = document.createElement("div");
  screen.id = "gate";
  const show = html => { screen.innerHTML = html; if (!screen.isConnected) document.body.append(screen); };

  if (!cfg.url || !cfg.key || !window.supabase) {
    show('<form><h1>دفتر رسايلي</h1><p>' + (window.supabase ? "الموقع لسه محتاج يتربط. اكتب Project URL والمفتاح في ملف config.js وارفع الفولدر تاني." : "مش قادر أحمّل ملفات المزامنة. اتأكد من النت واعمل ريفريش.") + '</p></form>');
    window.claude = { use: () => new Promise(() => {}) };
    return;
  }
  const sb = window.supabase.createClient(cfg.url, cfg.key);

  const ready = new Promise(async done => {
    const { data } = await sb.auth.getSession();
    if (data.session) return done(data.session.user);
    show('<form><h1>دفتر رسايلي</h1><input id="em" type="email" placeholder="الإيميل" autocomplete="username" required><input id="pw" type="password" placeholder="كلمة السر" autocomplete="current-password" required><button class="primary">دخول</button><p id="gerr" role="alert"></p></form>');
    screen.querySelector("form").onsubmit = async e => {
      e.preventDefault();
      const r = await sb.auth.signInWithPassword({ email: screen.querySelector("#em").value.trim(), password: screen.querySelector("#pw").value });
      if (r.error) { screen.querySelector("#gerr").textContent = "ماقدرتش أدخل. راجع الإيميل وكلمة السر والنت."; return; }
      screen.remove(); done(r.data.user);
    };
  });
  window.logout = async () => { await sb.auth.signOut(); location.reload(); };

  async function sign(rows) {
    const need = [...new Set(rows.flatMap(r => [r.data.img, r.data.aud, r.data.file]).filter(x => x && !urls.has(x)))];
    if (!need.length) return;
    const uid = (await ready).id;
    const { data } = await sb.storage.from("files").createSignedUrls(need.map(x => uid + "/" + x), 604800);
    (data || []).forEach((d, i) => d.signedUrl && urls.set(need[i], d.signedUrl));
  }

  const cols = {};
  function col(name) {
    if (cols[name]) return cols[name];
    const c = { rows: new Map(), wait: new Set(), subs: [], field: "at", dir: "asc", max: 1000, loaded: false, seq: 0 };
    c.emit = (fromCache = false) => {
      const list = [...c.rows].map(([id, data]) => ({ id, data }))
        .sort((a, b) => (a.data[c.field] - b.data[c.field]) * (c.dir === "desc" ? -1 : 1)).slice(0, c.max);
      const snap = { metadata: { fromCache }, docs: list.map(r => ({ id: r.id, data: () => r.data, metadata: { hasPendingWrites: c.wait.has(r.id) } })) };
      c.subs.forEach(s => s.next(snap));
    };
    c.load = async () => {
      const seq = ++c.seq;
      const { data, error } = await sb.from("items").select("id,data").eq("col", name)
        .order("data->at", { ascending: c.dir !== "desc" }).limit(c.max);
      if (seq !== c.seq) return;
      if (error) { if (!c.loaded) c.subs.forEach(s => s.error && s.error(error)); return; }
      await sign(data);
      if (seq !== c.seq) return;
      const keep = [...c.wait].map(id => [id, c.rows.get(id)]);
      c.rows = new Map(data.map(r => [r.id, r.data]));
      keep.forEach(([id, d]) => d && c.rows.set(id, d));
      c.loaded = true; c.emit();
    };
    return (cols[name] = c);
  }

  function docRef(name, id) {
    const c = col(name);
    const save = async data => {
      const before = c.rows.get(id);
      c.seq++; c.rows.set(id, data); c.wait.add(id);
      await sign([{ data }]); c.emit();
      const { error } = await sb.from("items").upsert({ col: name, id, data }, { onConflict: "user_id,col,id" });
      c.wait.delete(id);
      if (error) { before ? c.rows.set(id, before) : c.rows.delete(id); c.emit(); throw error; }
      c.emit(); c.load();
    };
    return {
      id,
      set: save,
      update: patch => save({ ...c.rows.get(id), ...patch }),
      delete: async () => {
        const { error } = await sb.from("items").delete().eq("col", name).eq("id", id);
        if (error) throw error;
        c.seq++; c.rows.delete(id); c.emit(); c.load();
      }
    };
  }

  function collection(name) {
    const q = {
      orderBy: (f, d = "asc") => { Object.assign(col(name), { field: f, dir: d }); return q; },
      limit: n => { col(name).max = n; return q; },
      doc: id => docRef(name, id || crypto.randomUUID()),
      onSnapshot: (next, error) => { const c = col(name); c.subs.push({ next, error }); c.load(); }
    };
    return q;
  }

  const refresh = () => Object.values(cols).forEach(c => c.load());
  ready.then(() => {
    let t;
    sb.channel("items").on("postgres_changes", { event: "*", schema: "public", table: "items" },
      () => { clearTimeout(t); t = setTimeout(refresh, 250); }).subscribe();
    document.addEventListener("visibilitychange", () => document.hidden || refresh());
    window.addEventListener("online", refresh);
    setInterval(() => document.hidden || refresh(), 30000);
  });

  const assets = {
    upload: async blob => {
      const id = crypto.randomUUID(), uid = (await ready).id;
      const type = blob.type.replace(/^video\//, "audio/");
      const { error } = await sb.storage.from("files").upload(uid + "/" + id, blob, { contentType: type });
      if (error) throw error;
      urls.set(id, URL.createObjectURL(blob));
      return { id };
    },
    delete: async id => {
      const { error } = await sb.storage.from("files").remove([(await ready).id + "/" + id]);
      if (error) throw error;
    }
  };

  window.claude = { use: async n => {
    if (n === "permissions") return null;
    const user = await ready;
    if (n === "db") return { doc: () => ({ collection }) };
    if (n === "user") return { id: async () => user.id };
    return assets;
  } };
})();
